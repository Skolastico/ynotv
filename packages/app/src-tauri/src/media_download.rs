//! Windows media downloads. Only publish a completed, verified file to the selected path.
use std::{path::{Path, PathBuf}, process::Stdio, time::{Duration, Instant}};
use futures_util::StreamExt;
use tokio::{fs, io::{AsyncBufReadExt, AsyncReadExt, AsyncWriteExt, BufReader}, process::Command};

use super::{DownloadRequest, parse_ytdlp_line};

#[derive(Debug, PartialEq, Eq, Clone, Copy)]
enum Container { Mkv, Mp4, Ts }

impl Container {
    fn from_path(path: &str) -> Result<Self, String> {
        match Path::new(path).extension().and_then(|v| v.to_str()).unwrap_or_default().to_ascii_lowercase().as_str() {
            "mkv" => Ok(Self::Mkv),
            "mp4" => Ok(Self::Mp4),
            "ts" => Ok(Self::Ts),
            _ => Err("Choose an MKV, MP4 or TS file.".into()),
        }
    }

    fn accepts(self, header: &[u8]) -> bool {
        match self {
            Self::Mkv => header.starts_with(&[0x1a, 0x45, 0xdf, 0xa3]) && header.windows(8).any(|s| s == b"matroska"),
            Self::Mp4 => header.get(4..8) == Some(b"ftyp"),
            Self::Ts => header.first() == Some(&0x47) && header.get(188) == Some(&0x47),
        }
    }
}

fn is_playlist(url: &reqwest::Url) -> bool {
    url.path().to_ascii_lowercase().ends_with(".m3u8") || url.query_pairs().any(|(key, value)| {
        (key.eq_ignore_ascii_case("format") || key.eq_ignore_ascii_case("output"))
            && (value.eq_ignore_ascii_case("m3u8") || value.eq_ignore_ascii_case("hls"))
    })
}

pub(super) struct Files {
    target: PathBuf,
    raw: PathBuf,
    converted: PathBuf,
    format: Container,
}

impl Files {
    pub fn new(target: &str, id: &str) -> Result<Self, String> {
        if id.is_empty() || id.len() > 80 || !id.bytes().all(|c| c.is_ascii_alphanumeric() || c == b'_' || c == b'-') {
            return Err("Invalid download ID".into());
        }
        let format = Container::from_path(target)?;
        let ext = match format { Container::Mkv => "mkv", Container::Mp4 => "mp4", Container::Ts => "ts" };
        let parent = Path::new(target).parent().ok_or("Invalid output path")?;
        Ok(Self {
            target: target.into(),
            raw: parent.join(format!(".ynotv-{id}.part.ts")),
            converted: parent.join(format!(".ynotv-{id}.remux.{ext}")),
            format,
        })
    }

    pub fn is_mkv(&self) -> bool { self.format == Container::Mkv }
    pub fn input(&self) -> &Path { &self.raw }
    pub fn output(&self) -> &Path { &self.converted }

    pub async fn discard(&self, keep_partial: bool) {
        let _ = fs::remove_file(&self.converted).await;
        let _ = fs::remove_file(self.raw.with_extension("hls-subs.mkv")).await;
        if !keep_partial {
            let _ = fs::remove_file(&self.raw).await;
            let _ = fs::remove_file(self.raw.with_extension("ts.ytdl")).await;
        }
    }

    pub async fn size(&self) -> u64 {
        fs::metadata(&self.raw).await.map(|f| f.len()).unwrap_or(0)
    }

    async fn matches(&self, path: &Path) -> Result<bool, String> {
        let mut buf = [0; 512];
        let mut file = fs::File::open(path).await.map_err(|e| e.to_string())?;
        let n = file.read(&mut buf).await.map_err(|e| e.to_string())?;
        if n < 16 || buf.starts_with(b"#EXTM3U") || buf.starts_with(b"<") {
            return Err("The provider did not return a video file.".into());
        }
        Ok(self.format.accepts(&buf[..n]))
    }

    pub async fn prepare(&self, ffmpeg: Option<&Path>) -> Result<&Path, String> {
        if self.matches(&self.raw).await? { return Ok(&self.raw); }
        let exe = ffmpeg.ok_or("FFmpeg is required for this file format.")?;
        let mut cmd = process(exe);
        cmd.args(["-nostdin", "-loglevel", "error", "-protocol_whitelist", "file", "-i"])
            .arg(&self.raw)
            .args(["-map", "0:v?", "-map", "0:a?", "-c:v", "copy", "-c:a", "copy"]);
        if self.format != Container::Ts {
            cmd.args(["-map", "0:s?", "-c:s", if self.is_mkv() { "srt" } else { "mov_text" }]);
        }
        let status = cmd.arg("-y").arg(&self.converted).status().await.map_err(|e| e.to_string())?;
        if !status.success() {
            return Err("FFmpeg could not copy the tracks into this format. Try the original format.".into());
        }
        Ok(&self.converted)
    }

    pub async fn publish(&self, path: &Path) -> Result<u64, String> {
        if !self.matches(path).await? { return Err("The file does not match the selected format.".into()); }
        let len = fs::metadata(path).await.map_err(|e| e.to_string())?.len();
        // Keep the rename and success return in the same poll. A late cancellation must not
        // report that a file was discarded after the target was already replaced.
        std::fs::rename(path, &self.target).map_err(|e| format!("Could not save the download: {e}"))?;
        Ok(len)
    }
}

fn process(path: &Path) -> Command {
    let mut cmd = Command::new(path);
    cmd.kill_on_drop(true).stdin(Stdio::null()).stdout(Stdio::null()).stderr(Stdio::null());
    #[cfg(windows)]
    cmd.creation_flags(0x08000000);
    cmd
}

fn status_error(code: u16) -> String {
    format!("The provider returned HTTP {code}.")
}

fn http_status(line: &str) -> Option<u16> {
    for marker in ["HTTP error ", "HTTP Error ", "Server returned ", "HTTPError "] {
        if let Some((_, tail)) = line.split_once(marker) {
            if let Some(code @ 400..=599) = tail.get(..3).and_then(|s| s.parse().ok()) {
                return Some(code);
            }
        }
    }
    None
}

pub(super) type Progress<'a> = dyn Fn(f64, u64, Option<u64>, u64) + Sync + 'a;

fn progress_percent(n: u64, total: Option<u64>) -> f64 {
    total.filter(|&t| t > 0).map(|t| (n as f64 * 98.0 / t as f64).min(98.0)).unwrap_or_default()
}

fn parse_clock(s: &str) -> Option<f64> {
    let mut parts = s.split(':');
    let h = parts.next()?.parse::<u64>().ok()?;
    let m = parts.next()?.parse::<u64>().ok()?;
    let s = parts.next()?.parse::<f64>().ok()?;
    Some(h as f64 * 3600. + m as f64 * 60. + s)
}

// Use the playback provider's URL and user agent directly. Never echo FFmpeg/yt-dlp
// diagnostics: they can contain credentials and time-limited URLs.
async fn playlist(
    ffmpeg: Option<&Path>, ytdl: Option<&Path>, url: &str, ua: &str,
    files: &Files, duration: Option<u64>, report: &Progress<'_>,
) -> Result<(), String> {
    if let Some(exe) = ffmpeg {
        let mut cmd = process(exe);
        cmd.args(["-hide_banner", "-nostdin", "-nostats", "-progress", "pipe:2",
            "-rw_timeout", "25000000", "-protocol_whitelist", "http,https,tcp,tls,crypto,data", "-user_agent"])
            .arg(ua).arg("-i").arg(url)
            .args(["-c", "copy", "-f", "mpegts", "-y"]).arg(files.input())
            .stderr(Stdio::piped());
        if let Ok(mut child) = cmd.spawn() {
            let mut reader = BufReader::new(child.stderr.take().ok_or("Cannot read FFmpeg status")?).lines();
            let start = Instant::now();
            let mut seconds = duration.unwrap_or_default() as f64;
            let mut bytes = 0;
            let mut code = None;
            let mut missing = false;
            while let Some(line) = reader.next_line().await.map_err(|_| "Cannot read FFmpeg status")? {
                if let Some(raw) = line.strip_prefix("total_size=") {
                    bytes = raw.parse::<u64>().unwrap_or(bytes);
                } else if let Some(raw) = line.strip_prefix("out_time=") {
                    let pos = parse_clock(raw).unwrap_or_default();
                    let pct = if seconds > 0. { (pos * 98. / seconds).clamp(0., 98.) } else { 0. };
                    report(pct, bytes, None, (bytes as f64 / start.elapsed().as_secs_f64().max(0.1)) as u64);
                } else if seconds == 0. && line.trim_start().starts_with("Duration: ") {
                    let time = line.trim_start().trim_start_matches("Duration: ").split(',').next().unwrap_or("");
                    seconds = parse_clock(time).unwrap_or_default();
                } else if let Some(status) = http_status(&line) {
                    code = Some(status);
                } else if line.contains("failed to open segment") || line.contains("Failed to open segment") {
                    missing = true;
                }
            }
            let status = child.wait().await.map_err(|e| e.to_string())?;
            if status.success() && !missing && files.size().await > 0 { return Ok(()); }
            if let Some(code) = code { return Err(status_error(code)); }
            if missing { return Err("The provider could not deliver every HLS segment.".into()); }
        }
        let _ = fs::remove_file(files.input()).await;
    }

    // Some playlists need an extractor. Do not mask partial or failed transfers as success.
    let mut cmd = process(ytdl.ok_or("Failed to download the video playlist.")?);
    cmd.args(["--ignore-config", "--no-playlist", "--no-part", "--force-overwrites",
        "--abort-on-unavailable-fragments", "--newline", "--progress", "--hls-use-mpegts",
        "--no-check-formats", "--user-agent"]).arg(ua);
    if let Some(exe) = ffmpeg { cmd.arg("--ffmpeg-location").arg(exe); }
    let template = files.input().to_string_lossy().replace('%', "%%");
    let mut child = cmd.arg("-o").arg(template).arg("--").arg(url)
        .stdout(Stdio::piped()).stderr(Stdio::piped()).spawn().map_err(|e| e.to_string())?;
    let mut reader = BufReader::new(child.stdout.take().ok_or("Cannot read yt-dlp status")?).lines();
    let mut errors = BufReader::new(child.stderr.take().ok_or("Cannot read yt-dlp errors")?).lines();
    let (_, code) = tokio::join!(async {
        let mut start = Instant::now();
        while let Ok(Some(line)) = reader.next_line().await {
            if start.elapsed() < Duration::from_millis(500) { continue; }
            if let (Some(pct), speed, total) = parse_ytdlp_line(&line) {
                report(pct * 0.98, (total.unwrap_or_default() as f64 * pct / 100.) as u64, total, speed.unwrap_or_default());
                start = Instant::now();
            }
        }
    }, async {
        let mut code = None;
        while let Ok(Some(line)) = errors.next_line().await {
            code = http_status(&line).or(code);
        }
        code
    });
    let status = child.wait().await.map_err(|e| e.to_string())?;
    if status.success() && files.size().await > 0 { Ok(()) }
    else { Err(code.map(status_error).unwrap_or_else(|| "Failed to download the video playlist.".into())) }
}

fn range_end_total(range: &str, expected: u64) -> Option<u64> {
    let (interval, total) = range.strip_prefix("bytes ")?.split_once('/')?;
    let (start, end) = interval.split_once('-')?;
    let total = total.parse::<u64>().ok()?;
    let end = end.parse::<u64>().ok()?;
    (start.parse::<u64>().ok()? == expected && end >= expected && end < total).then_some(total)
}

/// Returns true for playlists, including direct links redirected to a manifest.
pub(super) async fn transfer(
    request: &DownloadRequest, files: &Files, ffmpeg: Option<&Path>, ytdl: Option<&Path>, report: &Progress<'_>,
) -> Result<bool, String> {
    let url = reqwest::Url::parse(&request.url).map_err(|_| "Invalid download URL.")?;
    if !matches!(url.scheme(), "http" | "https") { return Err("An HTTP(S) download URL is required.".into()); }
    let ua = request.user_agent.as_deref().map(str::trim).filter(|s| !s.is_empty()).unwrap_or("VLC/3.0.18 LibVLC/3.0.18");
    if ua.contains(['\r', '\n']) { return Err("Invalid user agent.".into()); }
    let fetch_playlist = || playlist(ffmpeg, ytdl, &request.url, ua, files, request.duration_secs, report);
    if is_playlist(&url) { return fetch_playlist().await.map(|_| true); }
    let client = reqwest::Client::builder()
        .connect_timeout(Duration::from_secs(10)).read_timeout(Duration::from_secs(30))
        .user_agent(ua).build().map_err(|_| "Invalid HTTP configuration.")?;
    let mut written = if request.resume == Some(true) { files.size().await } else { 0 };
    let mut req = client.get(url).header(reqwest::header::ACCEPT_ENCODING, "identity");
    if written > 0 { req = req.header(reqwest::header::RANGE, format!("bytes={written}-")); }
    let response = req.send().await.map_err(|e| e.without_url().to_string())?;
    let status = response.status();
    if !status.is_success() { return Err(status_error(status.as_u16())); }
    let mime = response.headers().get(reqwest::header::CONTENT_TYPE).and_then(|v| v.to_str().ok()).unwrap_or("").to_ascii_lowercase();
    if is_playlist(response.url()) || mime.contains("mpegurl") {
        drop(response);
        return fetch_playlist().await.map(|_| true);
    }
    if mime.starts_with("text/html") || mime.starts_with("application/json") {
        return Err("The provider did not return a video file.".into());
    }
    let total = if status == reqwest::StatusCode::PARTIAL_CONTENT {
        let range = response.headers().get(reqwest::header::CONTENT_RANGE)
            .and_then(|v| v.to_str().ok()).and_then(|r| range_end_total(r, written));
        Some(range.ok_or("The provider returned an invalid resume position.")?)
    } else {
        written = 0;
        response.content_length()
    };
    let mut file = fs::OpenOptions::new().create(true).write(true)
        .truncate(written == 0).append(written > 0).open(files.input()).await.map_err(|e| e.to_string())?;
    let mut stream = response.bytes_stream();
    let mut last = Instant::now();
    let mut previous = written;
    while let Some(chunk) = stream.next().await {
        let buf = chunk.map_err(|e| e.without_url().to_string())?;
        file.write_all(&buf).await.map_err(|e| e.to_string())?;
        written += buf.len() as u64;
        if last.elapsed() >= Duration::from_millis(500) {
            let speed = ((written - previous) as f64 / last.elapsed().as_secs_f64()) as u64;
            report(progress_percent(written, total), written, total, speed);
            previous = written;
            last = Instant::now();
        }
    }
    file.flush().await.map_err(|e| e.to_string())?;
    if written == 0 || total.is_some_and(|t| t != written) { return Err("Incomplete video download.".into()); }
    Ok(false)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn playlists_and_ranges() {
        let url = |s| reqwest::Url::parse(s).unwrap();
        assert!(is_playlist(&url("https://example.test/a.M3U8?sig=ok")));
        assert!(is_playlist(&url("https://example.test/stream?format=hls")));
        assert!(!is_playlist(&url("https://example.test/movie.mp4?token=movie.m3u8")));
        assert_eq!(range_end_total("bytes 8-99/100", 8), Some(100));
        assert_eq!(range_end_total("bytes 0-99/100", 8), None);
        assert_eq!(range_end_total("bytes 3-100/100", 3), None);
        assert_eq!(http_status("ERROR: HTTP Error 403: Forbidden (private)"), Some(403));
        assert_eq!(http_status("[http] HTTP error 401 Unauthorized"), Some(401));
    }

    #[tokio::test]
    async fn cancellation_and_bad_input_preserve_existing_video() {
        let dir = tempfile::tempdir().unwrap();
        let target = dir.path().join("movie.mkv");
        let target = target.to_str().unwrap();
        fs::write(target, b"old video").await.unwrap();
        assert!(Files::new(target, "../unsafe").is_err());
        let files = Files::new(target, "dl_a").unwrap();
        fs::write(files.input(), b"<html>not a video</html>").await.unwrap();
        assert!(files.prepare(None).await.is_err());
        files.discard(true).await;
        assert!(files.input().exists());
        files.discard(false).await;
        assert!(!files.input().exists());
        assert_eq!(fs::read(target).await.unwrap(), b"old video");
    }

    #[tokio::test]
    async fn ffmpeg_round_trip() {
        let Some(sample) = std::env::var_os("YNOTV_TEST_VIDEO") else { return };
        let dir = tempfile::tempdir().unwrap();
        let mut sample = PathBuf::from(sample);
        for ext in ["mp4", "MKV", "ts"] {
            let path = dir.path().join(format!("movie.{ext}"));
            let files = Files::new(path.to_str().unwrap(), "dl_test").unwrap();
            fs::copy(&sample, files.input()).await.unwrap();
            let ready = files.prepare(Some(Path::new("ffmpeg.exe"))).await.unwrap();
            assert_eq!(ready, files.output());
            assert!(files.publish(ready).await.unwrap() > 0);
            fs::copy(&path, files.input()).await.unwrap();
            assert_eq!(files.prepare(None).await.unwrap(), files.input());
            files.discard(false).await;
            sample = path;
        }
    }

    #[tokio::test]
    async fn loopback_downloads() {
        let Ok(host) = std::env::var("YNOTV_TEST_HTTP_PORT") else { return };
        let dir = tempfile::tempdir().unwrap();
        for resource in ["clip.m3u8", "redirect", "denied.m3u8", "clip.mp4", "ignored.mp4", "invalid.mp4"] {
            let path = dir.path().join("movie.mkv");
            let files = Files::new(path.to_str().unwrap(), "dl_test").unwrap();
            let req = DownloadRequest {
                id: "dl_test".into(), title: "Test".into(), duration_secs: None,
                url: format!("http://127.0.0.1:{host}/{resource}?test=private"),
                save_path: path.to_string_lossy().into_owned(), user_agent: Some("ynotv-check".into()),
                resume: Some(true), extract_subtitles: None,
            };
            let exe = Some(Path::new("ffmpeg.exe"));
            if resource.ends_with(".mp4") {
                let clip = fs::read(std::env::var_os("YNOTV_TEST_MP4").unwrap()).await.unwrap();
                fs::write(files.input(), &clip[..256]).await.unwrap();
            }
            let res = transfer(&req, &files, exe, None, &|_,_,_,_| {}).await;
            match resource {
                "denied.m3u8" => assert_eq!(res, Err(status_error(403))),
                "invalid.mp4" => assert!(res.is_err()),
                _ => {
                    let is_playlist = res.unwrap();
                    assert_eq!(is_playlist, !resource.ends_with(".mp4"));
                    if !is_playlist {
                        let clip = fs::read(std::env::var_os("YNOTV_TEST_MP4").unwrap()).await.unwrap();
                        assert_eq!(fs::read(files.input()).await.unwrap(), clip);
                    }
                    let ready = files.prepare(exe).await.unwrap();
                    assert!(files.publish(ready).await.unwrap() > 0);
                }
            }
            files.discard(false).await;
        }
    }
}
