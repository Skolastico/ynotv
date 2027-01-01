//! Windows MPV Implementation using Window Embedding
//! 
//! This module implements MPV playback on Windows by embedding MPV
//! directly into the Tauri window using the --wid flag.

use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::sync::{Arc, Mutex};
use std::time::Duration;
use tauri::{AppHandle, Emitter, Runtime, Manager};
use raw_window_handle::{HasWindowHandle, RawWindowHandle};
use tauri_plugin_shell::{ShellExt, process::{CommandEvent, CommandChild}};
use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader};
use tokio::net::windows::named_pipe::ClientOptions;
use serde_json::{json, Value};

/// One extra prebuffer on the next tune after repeated starvation. Only keep
/// the origin in memory, never the channel path, login or query string.
#[derive(Default)]
struct BufferHistory {
    origin: Option<String>,
    first: Option<std::time::Instant>,
    repeated: Option<std::time::Instant>,
}

impl BufferHistory {
    fn tune(&mut self, origin: Option<String>, now: std::time::Instant) -> bool {
        let protect = origin.is_some() && self.origin == origin
            && self.repeated.is_some_and(|at| now.duration_since(at) < Duration::from_secs(90));
        *self = Self { origin, ..Self::default() };
        protect
    }

    fn starved(&mut self, now: std::time::Instant) {
        if self.origin.is_none() { return; }
        if self.first.is_some_and(|at| now.duration_since(at) < Duration::from_secs(30)) {
            self.repeated = Some(now);
        }
        self.first = Some(now);
    }
}

pub struct MpvState {
    buffering: Arc<Mutex<BufferHistory>>,
    process: tokio::sync::Mutex<Option<tauri::async_runtime::JoinHandle<()>>>,
    pub child: Mutex<Option<CommandChild>>,
    pub pid: Mutex<u32>,
    pub main_hwnd: Mutex<isize>,
    pub ipc_tx: Mutex<Option<tokio::sync::mpsc::Sender<String>>>,
    pub pending_requests: Arc<Mutex<HashMap<u64, tokio::sync::oneshot::Sender<Result<Value, String>>>>>,
    pub request_id_counter: Mutex<u64>,
    // Concurrent init/stop callers must wait for actual readiness.
    lifecycle: tokio::sync::Mutex<()>,
    /// Target preview geometry (x, y, width, height) when embedded in preview box.
    /// None when in full player / fullscreen view (0, 0, 0, 0).
    pub target_geometry: Mutex<Option<(i32, i32, u32, u32)>>,
    /// Arguments of the most recent spawn, kept for support bundles: the
    /// effective command line is what explains playback behaviour, and the
    /// app log that carries it is only written when debug logging is on.
    pub last_spawn_args: Mutex<Vec<String>>,
}

impl MpvState {
    pub fn new() -> Self {
        MpvState {
            buffering: Arc::default(),
            process: tokio::sync::Mutex::new(None),
            child: Mutex::new(None),
            pid: Mutex::new(0),
            main_hwnd: Mutex::new(0),
            target_geometry: Mutex::new(None),
            ipc_tx: Mutex::new(None),
            pending_requests: Arc::new(Mutex::new(HashMap::new())),
            request_id_counter: Mutex::new(0),
            lifecycle: tokio::sync::Mutex::new(()),
            last_spawn_args: Mutex::new(Vec::new()),
        }
    }

    fn connected(&self) -> bool {
        self.ipc_tx.lock().unwrap().as_ref().is_some_and(|tx| !tx.is_closed())
    }

    // Keep ownership on timeout (or if the caller is cancelled). PID zero
    // with an outstanding waiter means the old process is still retiring.
    async fn wait_for_exit(&self, timeout: Duration) -> bool {
        let mut monitor = self.process.lock().await;
        if let Some(task) = monitor.as_mut() {
            if tokio::time::timeout(timeout, task).await.is_err() { return false; }
            *monitor = None;
        }
        true
    }

    /// A late EOF from an old pipe must never cancel a newer player's requests.
    /// Drop the reply senders so waiting commands wake up immediately.
    fn disconnect(&self, source: Option<&tokio::sync::mpsc::Sender<String>>) -> bool {
        let mut current = self.ipc_tx.lock().unwrap();
        if let Some(source) = source {
            if !current.as_ref().is_some_and(|tx| tx.same_channel(source)) {
                return false;
            }
        }
        *current = None;
        self.pending_requests.lock().unwrap().clear();
        true
    }
}

/// Fully reset MPV state so the next init attempt will respawn.
async fn kill_and_clear_state<R: Runtime>(app: &AppHandle<R>, state: &tauri::State<'_, MpvState>) {
    log::info!("[MPV] Clearing MPV state");
    let pid = std::mem::take(&mut *state.pid.lock().unwrap());
    app.state::<crate::audio_capture::AudioCaptureState>().clear_player(pid);
    state.disconnect(None);
    *state.buffering.lock().unwrap() = BufferHistory::default();
    *state.main_hwnd.lock().unwrap() = 0;
    *state.target_geometry.lock().unwrap() = None;
    let child = state.child.lock().unwrap().take();
    if let Some(child) = child {
        if let Err(e) = child.kill() {
            log::debug!("[MPV] Process {} ended or could not be stopped: {}", pid, e);
        }
    }
    // TerminateProcess is asynchronous. Let the shell's waiter reap the old
    // process before a new one reuses the same pipe and video surface. This
    // only runs on shutdown/restart, never when switching channels.
    if !state.wait_for_exit(Duration::from_millis(800)).await {
        log::warn!("[MPV] Process {} is still closing, deferring reuse of its pipe", pid);
    }
}

// The embedded and external players own the same native window. Hold the
// lifecycle lock until libmpv has actually attached to it.
pub(crate) async fn begin_embedded<'a, R: Runtime>(
    app: &AppHandle<R>,
    state: &'a tauri::State<'_, MpvState>,
) -> Result<tokio::sync::MutexGuard<'a, ()>, String> {
    let guard = state.lifecycle.lock().await;
    if state.process.lock().await.is_some() {
        kill_and_clear_state(app, state).await;
        if !state.wait_for_exit(Duration::from_millis(3500)).await {
            return Err("The previous MPV process is still shutting down".into());
        }
    }
    Ok(guard)
}

/// Check if a Windows process with the given PID is still alive.
#[cfg(target_os = "windows")]
fn is_process_alive(pid: u32) -> bool {
    use windows::Win32::System::Threading::{OpenProcess, PROCESS_QUERY_LIMITED_INFORMATION};
    use windows::Win32::Foundation::CloseHandle;
    unsafe {
        let handle = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid);
        if let Ok(h) = handle {
            if h.is_invalid() {
                return false;
            }
            let mut code: u32 = 0;
            let ok = windows::Win32::System::Threading::GetExitCodeProcess(h, &mut code);
            let _ = CloseHandle(h);
            if let Ok(_) = ok {
                return code == 259; // STILL_ACTIVE
            }
        }
    }
    false
}

#[cfg(not(target_os = "windows"))]
fn is_process_alive(_pid: u32) -> bool {
    false
}

#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct MpvStatus {
    pub playing: bool,
    pub volume: f64,
    pub muted: bool,
    pub position: f64,
    pub duration: f64,
    #[serde(rename = "pausedForCache")]
    pub paused_for_cache: bool,
    #[serde(rename = "coreIdle")]
    pub core_idle: bool,
    #[serde(rename = "eofReached")]
    pub eof_reached: bool,
    #[serde(rename = "videoFormat")]
    pub video_format: Option<String>,
    #[serde(rename = "videoTrackId")]
    pub video_track_id: Option<Value>,
}

// Borrow the fixed IPC identifiers from the line. An untagged enum would first
// materialize a generic copy of every event (including the entire cache tree).
#[derive(Deserialize, Debug)]
struct MpvResponse<'a> {
    event: Option<&'a str>,
    name: Option<&'a str>,
    request_id: Option<u64>,
    error: Option<String>,
    reason: Option<&'a str>,
    #[serde(alias = "file-error")]
    file_error: Option<String>,
    data: Option<Value>,
}

impl MpvResponse<'_> {
    // JSON IPC puts end-file fields next to "event". Older wrappers may
    // nest them inside "data". A normal stop/replace must never reconnect.
    fn end_file(&self) -> (&str, &str) {
        let nested = self.data.as_ref();
        let reason = self.reason.or_else(|| nested?.get("reason")?.as_str()).unwrap_or("");
        let error = self.file_error.as_deref()
            .or_else(|| nested?.get("file_error")?.as_str()).unwrap_or("");
        (reason, error)
    }
}

/// Find an MPV child HWND by exact Window Title using Win32 EnumChildWindows
pub fn find_mpv_hwnd_by_title(parent_hwnd_raw: isize, target_title: &str) -> Option<isize> {
    use windows::Win32::Foundation::{BOOL, HWND, LPARAM};
    use windows::Win32::UI::WindowsAndMessaging::{EnumChildWindows, GetWindowTextW, GetWindowTextLengthW, GetClassNameW};
    use std::os::windows::ffi::OsStrExt;

    let parent = HWND(parent_hwnd_raw as _);
    let is_main = target_title == "YNOTV_MPV_MAIN";
    
    // Convert target title to UTF-16
    let target_utf16: Vec<u16> = std::ffi::OsStr::new(target_title)
        .encode_wide()
        .chain(std::iter::once(0))
        .collect();

    struct SearchData {
        target: Vec<u16>,
        is_main: bool,
        result: isize,
        // Count of mpv-class windows seen so far, plus the first one.
        mpv_class_count: i32,
        first_mpv_class_hwnd: isize,
    }

    let mut data = SearchData {
        target: target_utf16,
        is_main,
        result: 0,
        mpv_class_count: 0,
        first_mpv_class_hwnd: 0,
    };

    unsafe extern "system" fn enum_proc(hwnd: HWND, lparam: LPARAM) -> BOOL {
        let data = &mut *(lparam.0 as *mut SearchData);

        let len = GetWindowTextLengthW(hwnd);
        if len > 0 {
            // Include space for null terminator
            let mut buf = vec![0u16; (len + 1) as usize];
            let actual_len = GetWindowTextW(hwnd, &mut buf);

            if actual_len > 0 {
                // Compare excluding null terminators
                let text = &buf[..actual_len as usize];
                let target = &data.target[..data.target.len() - 1]; // strip null

                if text == target {
                    data.result = hwnd.0 as isize;
                    return BOOL(0);
                }
            }
        }

        // For the main player, track mpv-class windows so we can fall back to
        // a class-only match when the exact title hasn't been applied yet.
        // Every mpv window (main AND multiview secondary slots) uses the "mpv"
        // window class, so a class-only match is only safe when exactly ONE
        // mpv window exists. With multiple mpv windows (multiview) a class
        // match would grab an arbitrary slot, leaving the slots randomly
        // displaced, so in that case require the exact title match.
        if data.is_main {
            let mut class_buf = [0u16; 64];
            let class_len = GetClassNameW(hwnd, &mut class_buf);
            if class_len > 0 {
                let class_str = String::from_utf16_lossy(&class_buf[..class_len as usize]);
                if class_str.eq_ignore_ascii_case("mpv") {
                    if data.mpv_class_count == 0 {
                        data.first_mpv_class_hwnd = hwnd.0 as isize;
                    }
                    data.mpv_class_count += 1;
                }
            }
        }

        BOOL(1)
    }

    unsafe {
        let _ = EnumChildWindows(
            parent,
            Some(enum_proc),
            LPARAM(&mut data as *mut SearchData as isize),
        );
    }

    if data.result == 0 && data.is_main && data.mpv_class_count == 1 {
        data.result = data.first_mpv_class_hwnd;
    }

    if data.result == 0 { None } else { Some(data.result) }
}

/// True if `hwnd_raw` still points at a live mpv window (class "mpv").
#[cfg(target_os = "windows")]
pub fn is_valid_mpv_hwnd(hwnd_raw: isize) -> bool {
    use windows::Win32::Foundation::HWND;
    use windows::Win32::UI::WindowsAndMessaging::{GetClassNameW, IsWindow};
    unsafe {
        let hwnd = HWND(hwnd_raw as _);
        if !IsWindow(hwnd).as_bool() {
            return false;
        }
        let mut class_buf = [0u16; 64];
        let class_len = GetClassNameW(hwnd, &mut class_buf);
        if class_len == 0 {
            return false;
        }
        let class_str = String::from_utf16_lossy(&class_buf[..class_len as usize]);
        class_str.eq_ignore_ascii_case("mpv")
    }
}

#[cfg(not(target_os = "windows"))]
pub fn is_valid_mpv_hwnd(_hwnd_raw: isize) -> bool {
    false
}

/// Find an MPV child HWND belonging to a specific process ID.
/// Uses Win32 GetWindowThreadProcessId to match the exact PID created by the mpv sidecar.
#[cfg(target_os = "windows")]
pub fn find_mpv_hwnd_by_pid(parent_hwnd_raw: isize, target_pid: u32) -> Option<isize> {
    use windows::Win32::Foundation::{BOOL, HWND, LPARAM};
    use windows::Win32::UI::WindowsAndMessaging::{EnumChildWindows, EnumWindows, GetClassNameW, GetWindowThreadProcessId};

    if target_pid == 0 {
        return None;
    }

    struct SearchData {
        target_pid: u32,
        result: isize,
    }

    let mut data = SearchData {
        target_pid,
        result: 0,
    };

    unsafe extern "system" fn enum_child_proc(hwnd: HWND, lparam: LPARAM) -> BOOL {
        let data = &mut *(lparam.0 as *mut SearchData);
        let mut process_id: u32 = 0;
        GetWindowThreadProcessId(hwnd, Some(&mut process_id));
        if process_id == data.target_pid {
            let mut class_buf = [0u16; 64];
            let class_len = GetClassNameW(hwnd, &mut class_buf);
            if class_len > 0 {
                let class_str = String::from_utf16_lossy(&class_buf[..class_len as usize]);
                if class_str.eq_ignore_ascii_case("mpv") {
                    data.result = hwnd.0 as isize;
                    return BOOL(0);
                }
            }
        }
        BOOL(1)
    }

    if parent_hwnd_raw != 0 {
        let parent = HWND(parent_hwnd_raw as _);
        unsafe {
            let _ = EnumChildWindows(
                parent,
                Some(enum_child_proc),
                LPARAM(&mut data as *mut SearchData as isize),
            );
        }
    }

    if data.result != 0 {
        return Some(data.result);
    }

    // Fallback: search top-level windows in case mpv was not an immediate child
    unsafe extern "system" fn enum_top_proc(hwnd: HWND, lparam: LPARAM) -> BOOL {
        let data = &mut *(lparam.0 as *mut SearchData);
        let mut process_id: u32 = 0;
        GetWindowThreadProcessId(hwnd, Some(&mut process_id));
        if process_id == data.target_pid {
            let mut class_buf = [0u16; 64];
            let class_len = GetClassNameW(hwnd, &mut class_buf);
            if class_len > 0 {
                let class_str = String::from_utf16_lossy(&class_buf[..class_len as usize]);
                if class_str.eq_ignore_ascii_case("mpv") {
                    data.result = hwnd.0 as isize;
                    return BOOL(0);
                }
            }
        }
        BOOL(1)
    }

    unsafe {
        let _ = EnumWindows(
            Some(enum_top_proc),
            LPARAM(&mut data as *mut SearchData as isize),
        );
    }

    if data.result != 0 {
        Some(data.result)
    } else {
        None
    }
}

#[cfg(not(target_os = "windows"))]
pub fn find_mpv_hwnd_by_pid(_parent_hwnd_raw: isize, _target_pid: u32) -> Option<isize> {
    None
}

fn get_socket_path() -> String {
    format!(r"\\.\pipe\mpv-socket-{}", std::process::id())
}

/// Spawn MPV embedded in the Tauri window.
/// If spawn fails and the ytdl-hook script-opts were auto-injected, retries once without them.
async fn spawn_mpv<R: Runtime>(app: &AppHandle<R>, state: &tauri::State<'_, MpvState>, custom_params: Vec<String>) -> Result<(), String> {
    match try_spawn_mpv(app, state, custom_params.clone(), true).await {
        Ok(()) => Ok(()),
        Err(e) => {
            // If the first attempt failed, check if we auto-injected the ytdl hook path.
            // Retry without it so we can isolate whether yt-dlp is the culprit.
            if state.process.lock().await.is_none() && crate::find_ytdl_path().is_some() && !crate::args_contains_ytdl_path(&custom_params) {
                log::warn!("[MPV] First spawn failed ({}). Retrying WITHOUT ytdl-hook path...", e);
                try_spawn_mpv(app, state, custom_params, false).await
            } else {
                Err(e)
            }
        }
    }
}

async fn try_spawn_mpv<R: Runtime>(app: &AppHandle<R>, state: &tauri::State<'_, MpvState>, custom_params: Vec<String>, inject_ytdl: bool) -> Result<(), String> {
    // Exclusive under lifecycle. Never open the previous session's pipe,
    // even if Windows takes longer than usual to release the GPU driver.
    if !state.wait_for_exit(Duration::from_millis(3500)).await {
        return Err("The previous MPV process is still shutting down".into());
    }
    let socket_path = get_socket_path();
    let window = app.get_window("main").ok_or("Main window not found")?;
    let hwnd = match window.window_handle().map_err(|e| e.to_string())?.as_raw() {
        RawWindowHandle::Win32(h) => h.hwnd.get(),
        _ => return Err("Unsupported window handle type".to_string()),
    };

    // Prepare arguments
    // Roll the diagnostics log over instead of deleting it: the retry loop and
    // setting changes respawn mpv, and the attempt that actually failed used to
    // be destroyed before a reporter could copy it. One generation is kept, and
    // the retention sweep cleans it up like any other log.
    let previous_log = get_mpv_log_path(app);
    if std::path::Path::new(&previous_log).exists() {
        let rotated = format!("{}.1.log", previous_log.trim_end_matches(".log"));
        let _ = std::fs::remove_file(&rotated);
        let _ = std::fs::rename(&previous_log, &rotated);
    }
    let mut args = vec![
        format!("--input-ipc-server={}", socket_path),
        format!("--wid={}", hwnd),
        "--title=YNOTV_MPV_MAIN".into(),
        "--force-window=immediate".into(),
        "--idle=yes".into(),
        "--keep-open=yes".into(),
        "--cache=yes".into(),
        "--no-osc".into(),
        "--no-osd-bar".into(),
        "--osd-level=0".into(),
        "--input-default-bindings=no".into(),
        "--no-input-cursor".into(),
        "--cursor-autohide=no".into(),
        "--msg-level=all=warn".into(),
        format!("--log-file={}", get_mpv_log_path(app)),
    ];

    // If SOCKS5 proxy is configured, pass it to MPV
    if let Ok(proxy) = std::env::var("ALL_PROXY") {
        args.push(format!("--http-proxy={}", proxy));
    }

    // Add custom parameters from settings
    for param in &custom_params {
        args.push(param.clone());
    }

    // Auto-detect yt-dlp / youtube-dl if user hasn't already specified it via script-opts.
    // MPV 0.40+ removed --ytdl-path; the correct option is now:
    //   --script-opts-append=ytdl_hook-ytdl_path=<path>
    if inject_ytdl && !crate::args_contains_ytdl_path(&args) {
        if let Some(ytdl) = crate::find_ytdl_path() {
            log::info!("[MPV] Auto-detected yt-dlp at: {}", ytdl);
            // Escape backslashes in the path for the script-opts value
            let escaped = ytdl.replace('\\', "\\\\");
            args.push(format!("--script-opts-append=ytdl_hook-ytdl_path={}", escaped));
        } else {
            log::info!("[MPV] No yt-dlp/youtube-dl found; YouTube URLs may fail");
        }
    }

    log::info!("[MPV] Spawning mpv with {} args: {:?}", args.len(), args);
    *state.last_spawn_args.lock().unwrap() = args.clone();

    // Launch MPV using shell plugin
    let sidecar = app.shell().sidecar("mpv")
        .map_err(|e| format!("Failed to create sidecar: {}", e))?;

    let cmd = sidecar.args(&args);
    // Install the monitor without an await point after a successful spawn.
    let mut proc_handle = state.process.lock().await;
    let (mut rx, child) = cmd.spawn()
        .map_err(|e| format!("Failed to spawn mpv: {}", e))?;

    let pid = child.pid();
    log::info!("[MPV] mpv spawned with pid={}", pid);
    *state.pid.lock().unwrap() = pid;
    *state.child.lock().unwrap() = Some(child);

    // Register the player without opening an audio stream for video or idle TV.
    app.state::<crate::audio_capture::AudioCaptureState>().set_player(app, pid);

    // Spawn a thread to monitor the process
    {
        let app_handle_for_stderr = app.clone();
        *proc_handle = Some(tauri::async_runtime::spawn(async move {
            // The mapping lives in mpv_error_parse so the embedded libmpv engine
            // reports the same strings for the same failures.
            let parse_and_emit = |line_str: &str, app_handle: &tauri::AppHandle<R>| {
                if let Some(error_msg) = crate::mpv_error_parse::http_error_message(line_str) {
                    // Log the status, keeping any credentials in the raw URL out of the log.
                    log::warn!("[MPV] HTTP error report: {}", error_msg);
                    let _ = app_handle.emit("mpv-http-error", error_msg);
                }
            };

            while let Some(event) = rx.recv().await {
                if *app_handle_for_stderr.state::<MpvState>().pid.lock().unwrap() != pid {
                    // The process was stopped deliberately. Drain its output
                    // without forwarding stale errors into the next session.
                    if matches!(event, CommandEvent::Terminated(_)) { break; }
                    continue;
                }
                let event: CommandEvent = event;
                match event {
                    CommandEvent::Stdout(line) => {
                        let stdout_str = String::from_utf8_lossy(&line).to_string();
                        parse_and_emit(&stdout_str, &app_handle_for_stderr);
                    },
                    CommandEvent::Stderr(line) => {
                        let stderr_str = String::from_utf8_lossy(&line).to_string();
                        parse_and_emit(&stderr_str, &app_handle_for_stderr);
                    },
                    CommandEvent::Error(e) => {
                        log::error!("[MPV] Process error: {}", e);
                    }
                    CommandEvent::Terminated(payload) => {
                        app_handle_for_stderr.state::<crate::audio_capture::AudioCaptureState>().clear_player(pid);
                        log::warn!("[MPV] Process terminated. code={:?} signal={:?}", payload.code, payload.signal);
                        let _ = app_handle_for_stderr.emit("mpv-terminated", "MPV process terminated unexpectedly");
                    }
                    _ => {}
                }
            }
            log::warn!("[MPV] Monitor task ended (process output channel closed)");
        }));
    }

    drop(proc_handle);
    let connect_res = connect_ipc(app, state, &socket_path, pid).await;

    if connect_res.is_err() {
        log::error!("[MPV] IPC connection failed: {:?}", connect_res);
        kill_and_clear_state(app, state).await;
    } else {
        #[cfg(target_os = "windows")]
        {
            if let Some(found) = find_mpv_hwnd_by_pid(hwnd as isize, pid) {
                *state.main_hwnd.lock().unwrap() = found;
                log::info!("[MPV] Main MPV HWND cached on spawn: {}", found);
            }
        }
    }

    connect_res
}

fn sample_due(last: &mut Option<std::time::Instant>, now: std::time::Instant, interval_ms: u64) -> bool {
    if last.is_some_and(|t| now.duration_since(t) < Duration::from_millis(interval_ms)) {
        return false;
    }
    *last = Some(now);
    true
}

// A sliding live cache often starts well after zero. mpv reports individual
// seekable ranges, which can be disjoint after a discontinuity or a seek.
// Keep the range containing the playhead (or the nearest one at a GOP edge).
fn timeshift_window(cache: &Value, position: f64) -> Option<Value> {
    let bounds = |start: &Value, end: &Value| {
        let start = start.as_f64()?.max(0.0);
        let end = end.as_f64()?;
        (end > start).then_some((start, end))
    };
    let (start, end) = if let Some(ranges) = cache["seekable-ranges"].as_array() {
        let distance = |&(a, b): &(f64, f64)| (position - position.clamp(a, b)).abs();
        ranges.iter().filter_map(|r| bounds(&r["start"], &r["end"]))
            .min_by(|a, b| distance(a).total_cmp(&distance(b)))?
    } else {
        bounds(&cache["cache-start"], &cache["cache-end"])?
    };
    let time = position.clamp(start, end);
    Some(json!({
        "cacheStart": start, "cacheEnd": end, "timePos": time,
        "behindLive": end - time, "cachedDuration": end - start,
    }))
}

// Submit subscriptions together. The mpv client ID for cache observation is
// also used by mpv_timeshift_observation when the setting changes at runtime.
async fn observe_playback(state: &MpvState, timeshift: bool) -> Result<(), String> {
    let properties = [
        (1, "pause"), (2, "volume"), (3, "mute"), (4, "time-pos"), (5, "duration"),
        (6, "demuxer-cache-state"), (7, "paused-for-cache"), (8, "core-idle"),
        (9, "vid"), (10, "video-format"), (11, "eof-reached"),
    ];
    let commands = properties.into_iter().filter(|(id, _)| *id != 6 || timeshift)
        .map(|(id, name)| send_command_internal(state, "observe_property", vec![json!(id), json!(name)]));
    let replies = futures_util::future::join_all(commands).await;
    // The basic pause observer confirms the pipe works. Older mpv versions
    // can lack optional properties, so do not fail startup for those.
    replies.into_iter().next().unwrap()?;
    if !state.connected() { return Err("IPC disconnected during startup".into()); }
    Ok(())
}

async fn write_commands(
    mut writer: impl tokio::io::AsyncWrite + Unpin,
    mut rx: tokio::sync::mpsc::Receiver<String>,
) -> std::io::Result<()> {
    while let Some(mut message) = rx.recv().await {
        // mpv accepts newline-delimited JSON. Coalesce only immediately
        // available commands, without delaying an isolated keypress or zap.
        message.push('\n');
        for _ in 1..32 {
            let Ok(next) = rx.try_recv() else { break };
            message.push_str(&next);
            message.push('\n');
        }
        writer.write_all(message.as_bytes()).await?;
    }
    Ok(())
}

async fn connect_ipc<R: Runtime>(
    app: &AppHandle<R>,
    state: &tauri::State<'_, MpvState>,
    socket_path: &str,
    pid: u32,
) -> Result<(), String> {
    let stream = {
        // The pipe usually exists long before the first second. Preserve the
        // previous 3.5 s startup budget on slow disks and antivirus scans.
        let deadline = tokio::time::Instant::now() + Duration::from_millis(3500);
        let mut delay = Duration::from_millis(10);
        loop {
            match ClientOptions::new().open(socket_path) {
                Ok(s) => break Ok(s),
                Err(_) if !is_process_alive(pid) => {
                    break Err(format!("mpv process (pid={}) died before IPC was ready", pid));
                }
                Err(_) if tokio::time::Instant::now() < deadline => {
                    tokio::time::sleep_until((tokio::time::Instant::now() + delay).min(deadline)).await;
                    delay = (delay * 2).min(Duration::from_millis(80));
                }
                Err(e) => break Err(format!("Failed to connect to named pipe: {}", e)),
            }
        }
    }?;

    let (reader, writer) = tokio::io::split(stream);
    let mut buf_reader = BufReader::new(reader);

    // Channel for sending commands
    let (tx, rx) = tokio::sync::mpsc::channel::<String>(32);
    // Clone sender so the reader task can fire fire-and-forget commands back into mpv
    let tx_for_reader = tx.clone();
    *state.ipc_tx.lock().unwrap() = Some(tx);

    let writer_app = app.clone();
    let writer_source = tx_for_reader.downgrade();
    tauri::async_runtime::spawn(async move {
        if let Err(error) = write_commands(writer, rx).await {
            if let Some(tx) = writer_source.upgrade() {
                if writer_app.state::<MpvState>().disconnect(Some(&tx)) {
                    log::warn!("[MPV] Pipe write failed: {error}");
                    let _ = writer_app.emit("mpv-error", "IPC connection lost");
                }
            }
        }
    });

    // Spawn reader task
    let app_handle = app.clone();
    let buffering = state.buffering.clone();
    let pending_requests = state.pending_requests.clone();

    tauri::async_runtime::spawn(async move {
        // tx_for_reader is used to send fire-and-forget IPC commands from within the reader task
        let mut line = String::new();
        let mut status = MpvStatus {
            playing: false,
            volume: 100.0,
            muted: false,
            position: 0.0,
            duration: 0.0,
            paused_for_cache: false,
            core_idle: true,
            eof_reached: false,
            video_format: None,
            video_track_id: None,
        };

        // Track the previous eof-reached value so we synthesize mpv-end-file
        // exactly once per file that reaches EOF. mpv runs with --keep-open=yes
        // (both platforms): at EOF it pauses on the last frame instead of
        // unloading, so the real end-file event is deferred until the file is
        // replaced or stopped — a killed live stream therefore never surfaces
        // an end-file with reason eof/network/error to the frontend. macOS
        // already compensates by polling eof-reached in its status monitor;
        // here the observed property delivers the same signal event-driven.
        let mut last_eof_reached = false;
        let mut last_progress = None;
        let mut last_cache = None;

        loop {
            line.clear();
            match buf_reader.read_line(&mut line).await {
                Ok(0) => break,
                Ok(_) => {
                    if let Ok(msg) = serde_json::from_str::<MpvResponse>(&line) {
                        match msg {
                            MpvResponse { event: Some(event), name, ref data, .. } => {
                                if event == "start-file" {
                                    // time-pos and duration can become unavailable between
                                    // files. Never send the old position with the new track.
                                    status.position = 0.0;
                                    status.duration = 0.0;
                                    status.paused_for_cache = false;
                                    status.eof_reached = false;
                                    last_eof_reached = false;
                                    status.core_idle = true;
                                    status.video_track_id = None;
                                    status.video_format = None;
                                    last_progress = None;
                                    last_cache = None;
                                    let _ = app_handle.emit("timeshift-update", ());
                                    let _ = app_handle.emit("mpv-status", &status);
                                } else if event == "file-loaded" {
                                    // mpv has just finished loading a new file and auto-selected
                                    // subtitle tracks (potentially activating both embedded CEA-608
                                    // closed-captions AND a soft WebVTT track simultaneously, which
                                    // causes duplicate/triple subtitle rendering).
                                    // Immediately disable all subtitle display here so the frontend's
                                    // autoSelectSubtitle logic can cleanly re-enable the right track.
                                    let disable_sid = json!({"command": ["set_property", "sid", "no"]});
                                    let _ = tx_for_reader.try_send(disable_sid.to_string());
                                    let _ = app_handle.emit("mpv-file-loaded", true);
                                } else if event == "seek" {
                                    last_progress = None;
                                    last_cache = None;
                                    // mpv started a seek — emit so the frontend can suppress
                                    // subtitle display during the seek on stalker portal VODs.
                                    let _ = app_handle.emit("mpv-seek", true);
                                } else if event == "playback-restart" {
                                    // mpv finished a seek and resumed playback — emit so the
                                    // frontend can re-run subtitle auto-selection.
                                    let _ = app_handle.emit("mpv-playback-restart", true);
                                } else if event == "property-change" {
                                    if let (Some(name), Some(data)) = (name, data) {
                                        match name {
                                            "pause" => status.playing = !data.as_bool().unwrap_or(false),
                                            "volume" => status.volume = data.as_f64().unwrap_or(100.0),
                                            "mute" => status.muted = data.as_bool().unwrap_or(false),
                                            "time-pos" => {
                                                let position = data.as_f64().unwrap_or(0.0);
                                                if status.position == 0.0 && position > 0.0 {
                                                    last_progress = None;
                                                }
                                                status.position = position;
                                            }
                                            "duration" => status.duration = data.as_f64().unwrap_or(0.0),
                                            "paused-for-cache" => {
                                                let paused = data.as_bool().unwrap_or(false);
                                                if paused && !status.paused_for_cache && status.playing && status.position > 0.0 {
                                                    buffering.lock().unwrap().starved(std::time::Instant::now());
                                                }
                                                status.paused_for_cache = paused;
                                            }
                                            "core-idle" => status.core_idle = data.as_bool().unwrap_or(false),
                                            "eof-reached" => {
                                                let eof = data.as_bool().unwrap_or(false);
                                                status.eof_reached = eof;
                                                if eof && !last_eof_reached {
                                                    // EOF while the file is still loaded (keep-open
                                                    // holds it) — the real end-file event is
                                                    // deferred until unload, so a killed live
                                                    // stream never surfaces end-file with reason
                                                    // eof/network/error. Surface both signals the
                                                    // real end-file handler would have emitted:
                                                    //  1) mpv-end-file (reason "eof") so VOD
                                                    //     natural-end detection / series advance
                                                    //     works without relying on heuristics;
                                                    //  2) mpv-stream-ended so the frontend's
                                                    //     event-based reconnect reacts to the death
                                                    //     (the mpv-end-file alone is ignored for
                                                    //     Live TV — its consumer is vodInfo-gated).
                                                    let _ = app_handle.emit("mpv-end-file", json!({
                                                        "reason": "eof",
                                                        "fileError": "",
                                                        "position": status.position,
                                                        "duration": status.duration,
                                                    }));
                                                    log::info!("[MPV] EOF reached (keep-open holding file), emitting mpv-stream-ended");
                                                    let _ = app_handle.emit("mpv-stream-ended", ());
                                                }
                                                last_eof_reached = eof;
                                            }
                                            "vid" => status.video_track_id = Some(data.clone()),
                                            "video-format" => status.video_format = data.as_str().map(|s| s.to_string()),
                                            "demuxer-cache-state" => {
                                                // This property has its own payload. It never
                                                // changes MpvStatus, so don't send both.
                                                if !sample_due(&mut last_cache, std::time::Instant::now(), if status.playing { 1000 } else { 500 }) {
                                                    continue;
                                                }
                                                let window = timeshift_window(&data, status.position);
                                                let _ = app_handle.emit("timeshift-update", window);
                                            }
                                            _ => {}
                                        }
                                        if name == "demuxer-cache-state" {
                                            continue;
                                        }
                                        // Keep full precision locally (including the end-file
                                        // snapshot). Only the UI clock needs a lower cadence.
                                        if (name == "duration" || (name == "time-pos" && status.playing && !status.core_idle))
                                            && !sample_due(&mut last_progress, std::time::Instant::now(), 250)
                                        {
                                            continue;
                                        }
                                        let _ = app_handle.emit("mpv-status", &status);
                                    }
                                } else if event == "end-file" {
                                    let (reason, file_error) = msg.end_file();
                                    if reason == "eof" && last_eof_reached {
                                        continue; // already signalled by keep-open
                                    }

                                    // Surface every end-file event with its reason so the frontend can
                                    // distinguish a natural EOF (playback finished) from errors/stop.
                                    // Also carry the position/duration observed at end-file time: after
                                    // EOF mpv unloads the file and resets time-pos to 0, so the
                                    // frontend can't rely on live state to know the episode finished.
                                    let _ = app_handle.emit("mpv-end-file", json!({
                                        "reason": reason,
                                        "fileError": file_error,
                                        "position": status.position,
                                        "duration": status.duration,
                                    }));

                                    if let Some(error_msg) = crate::mpv_error_parse::end_file_error_message(
                                        reason, file_error,
                                    ) {
                                        let _ = app_handle.emit("mpv-end-file-error", error_msg);
                                    }

                                    // Emit stream-ended for unexpected disconnections and hard playback errors.
                                    // "eof" fires when the server closes the connection (proxy killed, stream dropped).
                                    // "network" fires on network-level failures.
                                    // "error" covers HTTP/demux/load failures; a separate error overlay event is also emitted above.
                                    if matches!(reason, "eof" | "network" | "error") {
                                        log::info!("[MPV] Stream ended unexpectedly (reason={:?}), emitting mpv-stream-ended", reason);
                                        let _ = app_handle.emit("mpv-stream-ended", ());
                                    }
                                }
                            }
                            MpvResponse { request_id: Some(request_id), error, data, .. } => {
                                let mut pending = pending_requests.lock().unwrap();
                                if let Some(sender) = pending.remove(&request_id) {
                                    if let Some(err) = error {
                                        if err != "success" {
                                            let _ = sender.send(Err(err));
                                            continue;
                                        }
                                    }
                                    let _ = sender.send(Ok(data.unwrap_or(Value::Null)));
                                }
                            }
                            _ => {}
                        }
                    }
                }
                Err(_) => break,
            }
        }
        if app_handle.state::<MpvState>().disconnect(Some(&tx_for_reader)) {
            let _ = app_handle.emit("mpv-error", "IPC connection lost");
        }
    });

    let timeshift = crate::read_store_setting(app, "timeshiftEnabled")
        .and_then(|v| v.as_bool()).unwrap_or(true);
    observe_playback(state, timeshift).await?;
    let _ = app.emit("mpv-ready", true);
    Ok(())
}

async fn send_command_internal(
    state: &MpvState,
    command: &str,
    args: Vec<Value>,
) -> Result<Value, String> {
    let request_id = {
        let mut counter = state.request_id_counter.lock().unwrap();
        *counter += 1;
        *counter
    };

    let mut cmd_args = vec![Value::String(command.to_string())];
    cmd_args.extend(args);

    let cmd_json = json!({
        "command": cmd_args,
        "request_id": request_id
    });

    let (tx, rx) = tokio::sync::oneshot::channel();
    let sender = {
        // Bind the reply to this connection before a teardown can clear it.
        let current = state.ipc_tx.lock().unwrap();
        let sender = current.as_ref().ok_or("IPC not connected")?.clone();
        state.pending_requests.lock().unwrap().insert(request_id, tx);
        sender
    };
    if sender.send(cmd_json.to_string()).await.is_err() {
        state.pending_requests.lock().unwrap().remove(&request_id);
        return Err("IPC not connected".to_string());
    }

    match tokio::time::timeout(Duration::from_secs(5), rx).await {
        Ok(Ok(res)) => res,
        Ok(Err(_)) => Err("Channel closed".to_string()),
        Err(_) => {
            state.pending_requests.lock().unwrap().remove(&request_id);
            Err("Timeout".to_string())
        }
    }
}

pub async fn send_command<R: Runtime>(
    app: &AppHandle<R>,
    command: &str,
    args: Vec<Value>,
) -> Result<Value, String> {
    let state = app.state::<MpvState>();
    send_command_internal(&state, command, args).await
}

pub async fn init_mpv<R: Runtime>(app: AppHandle<R>, state: tauri::State<'_, MpvState>) -> Result<(), String> {
    init_mpv_with_params(app, state, Vec::new()).await
}

pub async fn init_mpv_with_params<R: Runtime>(
    app: AppHandle<R>,
    state: tauri::State<'_, MpvState>,
    custom_params: Vec<String>,
) -> Result<(), String> {
    let _lifecycle = state.lifecycle.lock().await;
    // If the user switched engines in settings without restarting, a stale
    // in-process libmpv instance may still be embedded in the window. Tear it
    // down so we never have two players drawing over each other.
    if app
        .state::<crate::mpv_core::MpvCoreState>()
        .mpv
        .lock()
        .unwrap()
        .is_some()
    {
        crate::mpv_core::kill_mpv(&app).await;
    }

    let (has_proc, pid) = {
        let proc = state.process.lock().await;
        let pid = *state.pid.lock().unwrap();
        (proc.is_some(), pid)
    };

    if has_proc && pid > 0 {
        if is_process_alive(pid) {
            if state.connected() {
                let _ = app.emit("mpv-ready", true);
                return Ok(());
            }
            state.disconnect(None);
            log::info!("[MPV] Process alive (pid={}), reconnecting IPC...", pid);
            let socket_path = get_socket_path();
            return connect_ipc(&app, &state, &socket_path, pid).await;
        } else {
            log::warn!("[MPV] Previous process (pid={}) is dead; clearing state and respawning", pid);
            kill_and_clear_state(&app, &state).await;
        }
    }

    spawn_mpv(&app, &state, custom_params).await
}

#[tauri::command]
pub async fn mpv_timeshift_observation(app: AppHandle, enabled: bool) -> Result<(), String> {
    let state = app.state::<MpvState>();
    if !state.connected() { return Ok(()); }
    // Re-registering the same ID in mpv adds a second observer.
    send_command_internal(&state, "unobserve_property", vec![json!(6)]).await?;
    if enabled {
        send_command_internal(&state, "observe_property", vec![json!(6), json!("demuxer-cache-state")]).await?;
    }
    Ok(())
}

// Probing MPEG-TS in RTP can incorrectly select MPEG-PS and wait forever.
// Keep the original URL (including @, interface and multicast options) intact.
pub(crate) fn is_rtp(url: &str) -> bool {
    url.get(..6).is_some_and(|s| s.eq_ignore_ascii_case("rtp://"))
}

pub(crate) fn custom_demuxer(args: &[String]) -> bool {
    args.iter().any(|arg| matches!(arg.trim_start_matches('-').split(['=', ' ']).next(),
        Some("demuxer" | "demuxer-lavf-format")))
}

// Per-file overrides expire on the next load, including the switch to VOD.
// Leave unknown formats, local recordings and user tuning alone.
fn live_options(url: &str, live: bool, timeshift: bool, args: &[String]) -> serde_json::Map<String, Value> {
    let mut options = serde_json::Map::new();
    if is_rtp(url) && !custom_demuxer(args) {
        options.insert("demuxer-lavf-format".into(), json!("mpegts"));
        return options;
    }
    if !live || !(url.starts_with("https://") || url.starts_with("http://")) {
        return options;
    }
    let path = url.split(['?', '#']).next().unwrap_or_default();
    let extension = path.rsplit('.').next().unwrap_or_default();
    let ts = extension.eq_ignore_ascii_case("ts");
    if !ts && !extension.eq_ignore_ascii_case("m3u8") {
        return options;
    }
    let custom = |key: &str| args.iter().any(|arg| {
        arg.trim_start_matches('-').split(['=', ' ']).next() == Some(key)
    });
    if !custom("demuxer-lavf-analyzeduration") && !custom("demuxer-lavf-probesize")
        && !custom("demuxer-lavf-o") && !custom("demuxer-lavf-probe-info") {
        // Direct MPEG-TS can start as soon as the first audio/video packets arrive.
        // HLS needs a larger probe. Recovery loads still use mpv's full defaults.
        options.insert("demuxer-lavf-analyzeduration".into(), json!(if ts { "0.25" } else { "0.5" }));
        // A failed direct tune should reach the backup channel immediately.
        // Otherwise mpv may start yt-dlp and fetch the same broken URL again.
        // Keep explicit extractor settings and non-live loads intact.
        if !custom("ytdl") && !custom("no-ytdl") && !custom("ytdl-format")
            && !custom("ytdl-raw-options") && !args.iter().any(|arg| arg.contains("ytdl_hook-try_ytdl_first")) {
            options.insert("ytdl".into(), json!("no"));
        }
    }
    // mpv normally donates unused read-ahead space to the rewind history.
    // Keep the configured history limit while letting the forward buffer grow
    // independently when playback pauses. Per-file only, never VOD.
    if timeshift && !custom("demuxer-donate-buffer") && !custom("no-demuxer-donate-buffer")
        && !custom("no-cache") && !args.iter().any(|a| a.trim_start_matches('-') == "cache=no")
    {
        options.insert("demuxer-donate-buffer".into(), json!("no"));
    }
    if !timeshift && !custom("cache-secs") && !custom("demuxer-readahead-secs")
        && !custom("demuxer-max-bytes") && !custom("cache-pause-wait") {
        options.insert("cache-secs".into(), json!("30"));
        // Keep the entire forward jitter buffer. Reclaim already played packets.
        if !custom("demuxer-max-back-bytes") {
            options.insert("demuxer-max-back-bytes".into(), json!("0"));
        }
    }
    options
}

// The bundled player uses curl for HTTP by default. A clean disconnect
// (a common live-TS failure) is EOF there. FFmpeg can reopen the same
// stream in its existing demuxer, preserving packets behind the playhead.
// HLS segments, recordings and custom transports must keep their own EOF.
fn tune_rewind_transport(
    opts: &mut serde_json::Map<String, Value>, url: &str, enabled: bool, args: &[String],
) {
    if !enabled || !opts.contains_key("demuxer-lavf-analyzeduration")
        || !url.split(['?', '#']).next().unwrap_or("").to_ascii_lowercase().ends_with(".ts")
        || args.iter().any(|arg| {
            let key = arg.trim_start_matches('-').split(['=', ' ']).next().unwrap_or("");
            key.starts_with("stream-lavf-o") || key.starts_with("curl-") || key.starts_with("no-curl-")
                || matches!(key, "http-proxy" | "demuxer" | "no-cache" | "network-timeout")
                || arg.trim_start_matches('-') == "cache=no"
        })
    {
        return;
    }
    opts.insert("curl-enabled".into(), json!("no"));
    opts.insert("stream-lavf-o".into(), json!(
        "reconnect=1,reconnect_streamed=1,reconnect_at_eof=1,reconnect_on_network_error=1,reconnect_delay_max=2,reconnect_max_retries=2,reconnect_delay_total_max=3"
    ));
}

fn tune_resources(
    opts: &mut serde_json::Map<String, Value>, quality: &str, recovering: bool, args: &[String],
) {
    if opts.is_empty() || recovering || quality == "quality" { return; }
    // Only trim read-ahead that we added ourselves. Keep the larger reserve
    // after repeated underruns, and never shrink the configured rewind window.
    if let Some(seconds) = opts.get_mut("cache-secs") {
        *seconds = json!(if quality == "performance" { "18" } else { "24" });
    }
    if quality != "performance" { return; }
    let has = |key: &str| args.iter().any(|arg| {
        arg.trim_start_matches('-').split(['=', ' ']).next() == Some(key)
    });
    // Preserve automatic sizing for renderers/filters with temporal references.
    if !args.iter().any(|a| a == "--vo=gpu") || !args.iter().any(|a| a == "--hwdec=auto")
        || args.iter().any(|arg| {
            let key = arg.trim_start_matches('-').split(['=', ' ']).next().unwrap_or("");
            key.starts_with("vf") || key.starts_with("glsl-shader") || key.starts_with("deinterlace")
                || matches!(key, "interpolation" | "hdr-compute-peak") && !arg.ends_with("=no")
                || matches!(key, "profile" | "gpu-api" | "gpu-context" | "hwdec-extra-frames"
                    | "video-reversal-buffer" | "play-direction" | "video-sync" | "tscale")
        })
    {
        return;
    }
    opts.insert("hwdec-extra-frames".into(), json!("4"));
    for key in ["correct-downscaling", "linear-downscaling"] {
        if !has(key) && !has(&format!("no-{key}")) {
            opts.insert(key.into(), json!("no"));
        }
    }
}

pub(crate) struct Tune {
    pub live: bool,
    pub quality: String,
    pub custom: Option<String>,
    pub full_probe: bool,
    pub timeshift: bool,
    pub reconnect: bool,
}

// Apply the selected profile in the same IPC message as a live tune. A slow
// property reply from the previous stream must not hold up the next one.
fn add_live_profile(opts: &mut serde_json::Map<String, Value>, quality: &str, custom: &str) {
    for entry in crate::mpv_quality_profile_args_live(quality) {
        let Some((key, value)) = entry.split_once('=') else { continue };
        // The spawn arguments also include the original profile. Only the
        // user's own flags should take precedence after switching profiles.
        if custom.lines().any(|arg| {
            let option = arg.trim().trim_start_matches('-').split(['=', ' ']).next().unwrap_or("");
            option == key || option.strip_prefix("no-") == Some(key)
        }) { continue; }
        opts.insert(key.into(), json!(value));
    }
}

pub(crate) async fn load_file<R: Runtime>(
    app: &AppHandle<R>, url: String, user_agent: Option<String>, tune: Tune,
) -> Result<(), String> {
    let Tune { live, timeshift, reconnect, full_probe, quality, custom } = tune;
    let quality = quality.as_str();
    let state = app.state::<MpvState>();
    let mut options = {
        let args = state.last_spawn_args.lock().unwrap();
        let mut opts = live_options(&url, live, timeshift, &args);
        tune_rewind_transport(&mut opts, &url, timeshift && reconnect, &args);
        let adaptive = opts.contains_key("demuxer-lavf-analyzeduration")
            && !args.iter().any(|arg| matches!(arg.trim_start_matches('-').split(['=', ' ']).next(),
                Some("cache-pause" | "no-cache-pause" | "cache-pause-initial" | "no-cache-pause-initial" |
                    "cache-pause-wait" | "no-cache" | "cache-secs" | "demuxer-readahead-secs"))
                || arg.trim_start_matches('-') == "cache=no");
        let origin = if adaptive {
            tauri::Url::parse(&url).ok().map(|u| u.origin().ascii_serialization())
        } else { None };
        let recovering = state.buffering.lock().unwrap().tune(origin, std::time::Instant::now());
        tune_resources(&mut opts, quality, recovering, &args);
        if live && !opts.is_empty() {
            add_live_profile(&mut opts, quality, custom.as_deref().unwrap_or_default());
        }
        // Local tuners and retries need a full probe for late tracks. Apply it
        // after transport selection so a slow tune still keeps live TS reconnects.
        if full_probe { opts.remove("demuxer-lavf-analyzeduration"); }
        if recovering {
            opts.insert("cache-pause-initial".into(), json!("yes"));
            opts.insert("cache-pause-wait".into(), json!("3.75"));
        }
        opts
    };
    if !options.is_empty() {
        // Reset sync together with the tune instead of waiting for a separate IPC reply.
        options.insert("audio-delay".into(), json!("0"));
        if let Some(agent) = &user_agent {
            options.insert("user-agent".into(), json!(agent));
        }
        let args = vec![json!(url), json!("replace"), json!(-1), Value::Object(options)];
        match send_command_internal(&state, "loadfile", args).await {
            // Older sidecars predate the insertion-index argument. A rejected
            // command never opened a connection, so retry without overrides.
            Err(error) if error == "invalid parameter" => {}
            result => return result.map(|_| ()),
        }
    }
    if live && !crate::mpv_quality_profile_args_live(quality).is_empty() {
        crate::apply_quality_profile_on_load(app, crate::PlayerEngine::Sidecar).await;
    }
    if let Some(agent) = user_agent {
        let _ = set_property(app, "user-agent".into(), json!(agent)).await;
    }
    let _ = set_property(app, "audio-delay".into(), json!(0.0)).await;
    send_command_internal(&state, "loadfile", vec![Value::String(url)]).await.map(|_| ())
}

pub async fn play<R: Runtime>(app: &AppHandle<R>) -> Result<(), String> {
    let state = app.state::<MpvState>();
    send_command_internal(&state, "set_property", vec![json!("pause"), json!(false)]).await.map(|_| ())
}

pub async fn pause<R: Runtime>(app: &AppHandle<R>) -> Result<(), String> {
    let state = app.state::<MpvState>();
    send_command_internal(&state, "set_property", vec![json!("pause"), json!(true)]).await.map(|_| ())
}

pub async fn resume<R: Runtime>(app: &AppHandle<R>) -> Result<(), String> {
    let state = app.state::<MpvState>();
    send_command_internal(&state, "set_property", vec![json!("pause"), json!(false)]).await.map(|_| ())
}

pub async fn stop<R: Runtime>(app: &AppHandle<R>) -> Result<(), String> {
    let state = app.state::<MpvState>();
    send_command_internal(&state, "stop", vec![]).await.map(|_| ())
}

pub async fn set_volume<R: Runtime>(app: &AppHandle<R>, volume: f64) -> Result<(), String> {
    let state = app.state::<MpvState>();
    send_command_internal(&state, "set_property", vec![json!("volume"), json!(volume)]).await.map(|_| ())
}

pub async fn seek<R: Runtime>(app: &AppHandle<R>, seconds: f64) -> Result<(), String> {
    let state = app.state::<MpvState>();
    send_command_internal(&state, "seek", vec![json!(seconds), json!("absolute")]).await.map(|_| ())
}

pub async fn toggle_mute<R: Runtime>(app: &AppHandle<R>) -> Result<(), String> {
    let state = app.state::<MpvState>();
    send_command_internal(&state, "cycle", vec![json!("mute")]).await.map(|_| ())
}

pub async fn cycle_audio<R: Runtime>(app: &AppHandle<R>) -> Result<(), String> {
    let state = app.state::<MpvState>();
    send_command_internal(&state, "cycle", vec![json!("audio")]).await.map(|_| ())
}

pub async fn cycle_sub<R: Runtime>(app: &AppHandle<R>) -> Result<(), String> {
    let state = app.state::<MpvState>();
    send_command_internal(&state, "cycle", vec![json!("sub")]).await.map(|_| ())
}

pub async fn get_track_list<R: Runtime>(app: &AppHandle<R>) -> Result<Value, String> {
    let state = app.state::<MpvState>();
    send_command_internal(&state, "get_property", vec![json!("track-list")]).await
}

pub async fn set_audio_track<R: Runtime>(app: &AppHandle<R>, id: i64) -> Result<(), String> {
    let state = app.state::<MpvState>();
    let value = if id == 0 {
        json!("no")
    } else {
        json!(id)
    };
    send_command_internal(&state, "set_property", vec![json!("aid"), value]).await.map(|_| ())
}

pub async fn set_subtitle_track<R: Runtime>(app: &AppHandle<R>, id: i64) -> Result<(), String> {
    let state = app.state::<MpvState>();
    let value = if id == 0 {
        json!("no")
    } else {
        json!(id)
    };
    send_command_internal(&state, "set_property", vec![json!("sid"), value]).await.map(|_| ())
}

pub async fn add_subtitle_file<R: Runtime>(
    app: &AppHandle<R>,
    file_path: String,
    flag: Option<String>,
    title: Option<String>,
    lang: Option<String>,
) -> Result<String, String> {
    // Jellyfin subtitle URLs end in `?api_key=...`, which mpv's runtime sub-add
    // can't identify (unknown format). Download them to a local temp file first.
    let resolved = crate::mpv_core::resolve_external_subtitle(&file_path).await;
    let state = app.state::<MpvState>();
    let f = match flag {
        Some(s) if !s.is_empty() => s,
        _ => "select".to_string(),
    };
    let mut cmd_args = vec![json!(resolved.clone()), json!(f)];
    if let Some(ref t) = title {
        let s = t.trim();
        if !s.is_empty() {
            cmd_args.push(json!(s));
            if let Some(ref l) = lang {
                let ls = l.trim();
                if !ls.is_empty() {
                    cmd_args.push(json!(ls));
                }
            }
        }
    }
    let has_meta = title.is_some();
    let res = send_command_internal(&state, "sub-add", cmd_args).await;
    if res.is_err() && has_meta {
        send_command_internal(&state, "sub-add", vec![json!(resolved.clone()), json!(f)])
            .await
            .map(|_| resolved)
    } else {
        res.map(|_| resolved)
    }
}

pub async fn remove_subtitle_file<R: Runtime>(app: &AppHandle<R>, file_path: String) -> Result<(), String> {
    let state = app.state::<MpvState>();
    // Get track list to find the subtitle with matching external filename
    let track_list = send_command_internal(&state, "get_property", vec![json!("track-list")]).await?;
    if let Some(tracks) = track_list.as_array() {
        for track in tracks {
            if let Some(t) = track.as_object() {
                let is_sub = t.get("type").and_then(|v| v.as_str()) == Some("sub");
                let external = t.get("external").and_then(|v| v.as_bool()).unwrap_or(false);
                let external_filename = t.get("external-filename").and_then(|v| v.as_str()).unwrap_or("");
                if is_sub && external && external_filename == file_path {
                    let id = t.get("id").and_then(|v| v.as_i64()).unwrap_or(0);
                    if id > 0 {
                        return send_command_internal(&state, "sub-remove", vec![json!(id)])
                            .await
                            .map(|_| {
                                // Free the temp file for downloaded Jellyfin subs.
                                if crate::mpv_core::is_jellyfin_subtitle_temp(&file_path) {
                                    let _ = std::fs::remove_file(&file_path);
                                }
                            });
                    }
                }
            }
        }
    }
    Ok(())
}

pub async fn set_property<R: Runtime>(
    app: &AppHandle<R>,
    name: String,
    value: Value,
) -> Result<(), String> {
    let state = app.state::<MpvState>();
    send_command_internal(&state, "set_property", vec![json!(name), value]).await.map(|_| ())
}

pub async fn get_property<R: Runtime>(app: &AppHandle<R>, name: String) -> Result<Value, String> {
    let state = app.state::<MpvState>();
    send_command_internal(&state, "get_property", vec![json!(name)]).await
}

/// One WebView round trip and one settings lookup for a stalled stream.
/// A property can be unavailable while mpv is replacing a file. Keep all
/// other readings and never return the demuxer's list of buffered ranges.
#[tauri::command]
pub async fn mpv_playback_health(app: AppHandle) -> Value {
    read_properties(&app, [
        "time-pos", "paused-for-cache", "cache-buffering-state", "demuxer-cache-state",
        "eof-reached", "core-idle", "idle-active",
    ]).await
}

// Each metadata probe used to read the settings store and cross the
// WebView boundary four times, including on slow connections and radio.
#[tauri::command]
pub async fn mpv_video_metadata(app: AppHandle) -> Value {
    let properties = read_properties(&app, [
        "width", "height", "estimated-vf-fps", "audio-params",
    ]).await;
    video_metadata(&properties)
}

fn video_metadata(properties: &Value) -> Value {
    let audio = &properties["audio-params"];
    json!({
        "width": properties["width"].as_u64().unwrap_or(0),
        "height": properties["height"].as_u64().unwrap_or(0),
        "fps": properties["estimated-vf-fps"].as_f64().unwrap_or(0.0),
        "audioChannels": audio["channel-count"].as_u64()
            .or_else(|| audio["channels"].as_u64()).unwrap_or(2),
    })
}

async fn read_properties<const N: usize>(app: &AppHandle, keys: [&'static str; N]) -> Value {
    let engine = crate::get_player_engine(app).await;
    let read = |key: &'static str| async move {
        match engine {
            crate::PlayerEngine::LibMpv => crate::mpv_core::get_property(app, key.into()).await,
            crate::PlayerEngine::Sidecar => get_property(app, key.into()).await,
        }
    };
    let values = futures_util::future::join_all(keys.map(read)).await;
    let mut snapshot = serde_json::Map::new();
    for (name, value) in keys.into_iter().zip(values) {
        let Ok(mut value) = value else { continue };
        if name == "demuxer-cache-state" {
            let Some(state) = value.as_object_mut() else { continue };
            state.retain(|key, _| matches!(key.as_str(),
                "cache-start" | "cache-end" | "cache-duration" | "reader-pts" | "fw-bytes"));
        }
        snapshot.insert(name.into(), value);
    }
    Value::Object(snapshot)
}

pub async fn sync_window<R: Runtime>(
    _app: &AppHandle<R>,
    _x: i32,
    _y: i32,
    _width: u32,
    _height: u32,
) -> Result<(), String> {
    // On Windows, MPV is embedded so no sync needed
    Ok(())
}


/// Physically resize the MPV embedded child window to a specific rect.
/// When all args are 0, restores MPV to fill the parent window.
///
/// On Windows, MPV is spawned with --wid=HWND which makes it a child window
/// that normally fills the entire parent. IPC video-zoom/align properties only
/// affect the video content *inside* the MPV window — the black MPV surface still
/// covers everything. The only way to expose the HTML cells underneath is to
/// resize the MPV child HWND to the intended quadrant via SetWindowPos.
pub async fn mpv_set_geometry<R: Runtime>(
    app: &AppHandle<R>,
    x: i32,
    y: i32,
    width: u32,
    height: u32,
) -> Result<(), String> {
    use windows::Win32::Foundation::{HWND};
    use windows::Win32::UI::WindowsAndMessaging::{
        SetWindowPos, SWP_NOZORDER, SWP_NOACTIVATE,
    };

    // Get the Tauri window's HWND
    let window = app.get_window("main")
        .ok_or("Main window not found")?;
    let handle = window.window_handle().map_err(|e| e.to_string())?;
    let parent_hwnd = match handle.as_raw() {
        raw_window_handle::RawWindowHandle::Win32(h) => HWND(h.hwnd.get() as _),
        _ => return Err("Unsupported window handle".to_string()),
    };

    // Determine the target rect
    let (tx, ty, tw, th) = if width == 0 && height == 0 {
        // Restore: fill entire parent window
        use windows::Win32::UI::WindowsAndMessaging::GetClientRect;
        let mut rect = windows::Win32::Foundation::RECT::default();
        unsafe { let _ = GetClientRect(parent_hwnd, &mut rect); }
        (0i32, 0i32, (rect.right - rect.left) as u32, (rect.bottom - rect.top) as u32)
    } else {
        (x, y, width, height)
    };

    let state = app.state::<MpvState>();
    if width == 0 && height == 0 {
        *state.target_geometry.lock().unwrap() = None;
    } else {
        *state.target_geometry.lock().unwrap() = Some((x, y, width, height));
    }

    let cached = *state.main_hwnd.lock().unwrap();
    let mut target_hwnd = if cached != 0 && is_valid_mpv_hwnd(cached) {
        Some(HWND(cached as _))
    } else {
        if cached != 0 {
            *state.main_hwnd.lock().unwrap() = 0;
        }
        None
    };

    if target_hwnd.is_none() {
        let pid = { *state.pid.lock().unwrap() };
        if pid > 0 {
            if let Some(found) = find_mpv_hwnd_by_pid(parent_hwnd.0 as isize, pid) {
                *state.main_hwnd.lock().unwrap() = found;
                target_hwnd = Some(HWND(found as _));
            }
        }
    }

    if target_hwnd.is_none() {
        if let Some(found) = find_mpv_hwnd_by_title(parent_hwnd.0 as isize, "YNOTV_MPV_MAIN") {
            *state.main_hwnd.lock().unwrap() = found;
            target_hwnd = Some(HWND(found as _));
        }
    }

    if target_hwnd.is_none() {
        log::warn!("[MPV] mpv_set_geometry: target MPV window not found (pid={})", *state.pid.lock().unwrap());
        // MPV window not found — fall back to IPC zoom/align
        return Ok(());
    }

    unsafe {
        SetWindowPos(
            target_hwnd.unwrap(),
            None,
            tx,
            ty,
            tw as i32,
            th as i32,
            SWP_NOZORDER | SWP_NOACTIVATE,
        ).map_err(|e| format!("SetWindowPos failed: {}", e))?;
    }

    Ok(())
}

pub async fn kill_mpv<R: Runtime>(app: &AppHandle<R>) {
    let state = app.state::<MpvState>();
    let _lifecycle = state.lifecycle.lock().await;
    kill_and_clear_state(app, &state).await;
}

/// Absolute path (forward-slash) of the mpv --log-file used for diagnostics.
pub fn get_mpv_log_path<R: Runtime>(app: &AppHandle<R>) -> String {
    let dir = app
        .path()
        .app_data_dir()
        .unwrap_or_else(|_| std::env::temp_dir());
    let _ = std::fs::create_dir_all(&dir);
    dir.join("mpv.log")
        .to_string_lossy()
        .replace('\\', "/")
}

/// Return the tail of the current mpv log file for the Diagnostics panel.
/// Scans a wide window then keeps only subtitle-relevant lines so that
/// verbose ffmpeg/vo chatter doesn't push the sub-add/decoder/sid events out.
pub async fn get_mpv_log<R: Runtime>(app: &AppHandle<R>, tail: usize) -> Result<Value, String> {
    let path = get_mpv_log_path(app);
    let content = std::fs::read_to_string(&path).unwrap_or_default();
    let scan = tail.max(8000);
    let all_lines: Vec<&str> = content.lines().collect();
    let start = all_lines.len().saturating_sub(scan);
    let keywords = [
        "sub", "sid", "ass", "osd", "track", "refresh", "fontselect", "srt", "vtt", "subrip",
        "mov_text",
    ];
    let mut kept: Vec<String> = Vec::new();
    for line in &all_lines[start..] {
        if keywords.iter().any(|k| line.to_ascii_lowercase().contains(k)) {
            kept.push(line.to_string());
        }
    }
    if kept.len() > 2000 {
        kept = kept[kept.len() - 2000..].to_vec();
    }
    Ok(json!({ "log": kept.join("\n"), "path": path, "filtered": true }))
}

/// Enable/disable verbose mpv logging at runtime (msg-level all=v / all=warn).
/// Call before reproducing so libass/demuxer/sub activity is captured in the log file.
pub async fn set_verbose_logging<R: Runtime>(app: &AppHandle<R>, enabled: bool) -> Result<(), String> {
    let state = app.state::<MpvState>();
    let level = if enabled { "all=v" } else { "all=warn" };
    send_command_internal(
        &state,
        "set_property",
        vec![json!("msg-level"), json!(level)],
    )
    .await
    .map(|_| ())
}

#[cfg(test)]
mod playback_tests {
    use super::*;

    #[test]
    fn metadata_keeps_numeric_channels_and_tolerates_unavailable_properties() {
        let data = video_metadata(&json!({
            "width": 3840, "height": 2160, "estimated-vf-fps": 59.94,
            "audio-params": { "channels": "5.1", "channel-count": 6 }
        }));
        assert_eq!(data, json!({"width":3840,"height":2160,"fps":59.94,"audioChannels":6}));
        assert_eq!(video_metadata(&Value::Null)["width"], 0);
        assert_eq!(video_metadata(&json!({}))["audioChannels"], 2);
    }

    #[tokio::test]
    async fn startup_pipelines_observers_and_matches_out_of_order_replies() {
        for timeshift in [false, true] {
            let state = MpvState::new();
            let (tx, mut rx) = tokio::sync::mpsc::channel(32);
            *state.ipc_tx.lock().unwrap() = Some(tx);
            let player = async {
                let mut ids = Vec::new();
                let mut observed = Vec::new();
                for _ in 0..if timeshift { 11 } else { 10 } {
                    let msg = tokio::time::timeout(Duration::from_secs(1), rx.recv()).await.unwrap().unwrap();
                    let command: Value = serde_json::from_str(&msg).unwrap();
                    assert_eq!(command["command"][0], "observe_property");
                    if command["command"][1] == 6 {
                        assert_eq!(command["command"][2], "demuxer-cache-state");
                    }
                    observed.push(command["command"][1].as_u64().unwrap());
                    ids.push(command["request_id"].as_u64().unwrap());
                }
                assert_eq!(observed.contains(&6), timeshift);
                for id in ids.into_iter().rev() {
                    let reply = state.pending_requests.lock().unwrap().remove(&id).unwrap();
                    reply.send(Ok(Value::Null)).unwrap();
                }
            };
            let (result, _) = tokio::join!(observe_playback(&state, timeshift), player);
            result.unwrap();
            assert!(state.pending_requests.lock().unwrap().is_empty());
        }
    }

    #[tokio::test]
    async fn a_slow_shutdown_keeps_the_waiter_until_the_process_has_exited() {
        let state = MpvState::new();
        let (done, exit) = tokio::sync::oneshot::channel::<()>();
        *state.process.lock().await = Some(tauri::async_runtime::spawn(async move {
            let _ = exit.await;
        }));
        assert!(!state.wait_for_exit(Duration::from_millis(5)).await);
        assert!(state.process.lock().await.is_some());
        assert!(!state.wait_for_exit(Duration::from_millis(5)).await);
        done.send(()).unwrap();
        assert!(state.wait_for_exit(Duration::from_secs(2)).await);
        assert!(state.process.lock().await.is_none());
        assert!(state.wait_for_exit(Duration::ZERO).await);
    }

    #[tokio::test]
    async fn disconnect_only_cancels_the_matching_session() {
        let state = MpvState::new();
        let (stale, _) = tokio::sync::mpsc::channel(1);
        let (current, mut rx) = tokio::sync::mpsc::channel(1);
        *state.ipc_tx.lock().unwrap() = Some(current.clone());
        let disconnect = async {
            rx.recv().await.unwrap();
            assert!(!state.disconnect(Some(&stale)));
            assert!(state.connected());
            assert_eq!(state.pending_requests.lock().unwrap().len(), 1);
            assert!(state.disconnect(Some(&current)));
        };
        let request = send_command_internal(&state, "stop", Vec::new());
        let (result, _) = tokio::join!(request, disconnect);
        assert_eq!(result.unwrap_err(), "Channel closed");
        assert!(!state.connected());
        assert!(state.pending_requests.lock().unwrap().is_empty());
    }

    #[tokio::test]
    async fn queued_commands_keep_newlines_and_order() {
        let (tx, rx) = tokio::sync::mpsc::channel(64);
        for id in 0..39 {
            tx.try_send(json!({"request_id": id}).to_string()).unwrap();
        }
        drop(tx);
        let mut bytes = Vec::new();
        write_commands(&mut bytes, rx).await.unwrap();
        assert_eq!(bytes.last(), Some(&b'\n'));
        let actual: Vec<u64> = std::str::from_utf8(&bytes).unwrap().lines()
            .map(|s| serde_json::from_str::<Value>(s).unwrap()["request_id"].as_u64().unwrap()).collect();
        assert_eq!(actual, (0..39).collect::<Vec<_>>());
    }

    #[test]
    fn ipc_decodes_events_and_direct_replies() {
        let tick: MpvResponse = serde_json::from_str(r#"{"event":"property-change","name":"time-pos","data":1.5}"#).unwrap();
        assert_eq!(tick.name, Some("time-pos"));
        assert_eq!(tick.data, Some(json!(1.5)));
        let reply: MpvResponse = serde_json::from_str(r#"{"request_id":12,"data":{"tracks":[]},"error":"success"}"#).unwrap();
        assert_eq!(reply.request_id, Some(12));
        assert_eq!(reply.data.unwrap()["tracks"], json!([]));
    }

    #[test]
    fn end_file_matches_real_sidecar_errors_and_channel_replacement() {
        for (line, reason, error) in [
            (r#"{"event":"end-file","reason":"error","playlist_entry_id":1,"file_error":"loading failed"}"#, "error", "loading failed"),
            (r#"{"event":"end-file","reason":"stop","playlist_entry_id":2}"#, "stop", ""),
            (r#"{"event":"end-file","reason":"eof"}"#, "eof", ""),
            (r#"{"event":"end-file","data":{"reason":"error","file_error":"demuxer failed"}}"#, "error", "demuxer failed"),
            (r#"{"event":"end-file","reason":"stop","data":{"reason":"error"}}"#, "stop", ""),
        ] {
            let event: MpvResponse = serde_json::from_str(line).unwrap();
            assert_eq!(event.end_file(), (reason, error));
        }
    }

    #[test]
    fn live_profiles_preserve_custom_properties_and_the_default_path() {
        let mut opts = serde_json::Map::new();
        add_live_profile(&mut opts, "balanced", "");
        assert!(opts.is_empty());
        add_live_profile(&mut opts, "quality", "  --no-deband\n--scale=spline36\n# --cscale=bilinear");
        assert!(!opts.contains_key("scale"));
        assert!(!opts.contains_key("deband"));
        assert_eq!(opts["cscale"], "ewa_lanczossharp");
        let mut perf = serde_json::Map::new();
        add_live_profile(&mut perf, "performance", "");
        assert_eq!(perf.len(), crate::mpv_quality_profile_args_live("performance").len());
        assert_eq!(perf["scale"], "bilinear");
    }

    #[test]
    fn resource_limits_respect_user_tuning_and_recovery() {
        let url = "https://example.test/live.ts";
        let args = ["--vo=gpu".into(), "--hwdec=auto".into()];
        for (profile, timeshift, recovering, expected) in [
            ("performance", false, false, "18"), ("balanced", false, false, "24"),
            ("quality", false, false, "30"), ("performance", false, true, "30"),
            ("performance", true, false, ""),
        ] {
            let mut opts = live_options(url, true, timeshift, &args);
            tune_resources(&mut opts, profile, recovering, &args);
            assert_eq!(opts.get("cache-secs").and_then(Value::as_str).unwrap_or(""), expected);
            assert_eq!(opts.contains_key("hwdec-extra-frames"), profile == "performance" && !recovering);
        }
        for custom in ["--vf=lavfi=yadif", "--interpolation=yes", "--deinterlace=yes", "--hwdec-extra-frames=12"] {
            let mut custom_args = args.to_vec();
            custom_args.push(custom.into());
            let mut opts = live_options(url, true, false, &custom_args);
            tune_resources(&mut opts, "performance", false, &custom_args);
            assert!(!opts.contains_key("hwdec-extra-frames"));
        }
    }

    #[test]
    fn additional_buffer_is_bound_to_origin_and_consumed_once() {
        let start = std::time::Instant::now();
        let at = |s| start + Duration::from_secs(s);
        let a = Some("https://a.test".to_owned());
        let mut history = BufferHistory::default();
        assert!(!history.tune(a.clone(), at(0)));
        history.starved(at(2));
        assert!(!history.tune(a.clone(), at(4)));
        history.starved(at(6));
        history.starved(at(9));
        assert!(history.tune(a.clone(), at(12)));
        assert!(!history.tune(a.clone(), at(13)));
        history.starved(at(20));
        history.starved(at(22));
        assert!(!history.tune(a.clone(), at(120)));
        history.starved(at(140));
        history.starved(at(142));
        assert!(!history.tune(Some("https://b.test".into()), at(145)));
        assert!(!history.tune(a, at(146)));
    }

    #[test]
    fn progress_gate_keeps_first_and_latest_ticks() {
        let start = std::time::Instant::now();
        let mut last = None;
        let sent: Vec<_> = (0..1000)
            .filter(|&ms| sample_due(&mut last, start + Duration::from_millis(ms), 250))
            .collect();
        assert_eq!(sent, [0, 250, 500, 750]);
        last = None; // a seek or a new file
        assert!(sample_due(&mut last, start + Duration::from_millis(751), 250));
    }

    #[test]
    fn rewind_follows_the_playable_range_even_across_gaps_and_eviction() {
        let cache = json!({
            "cache-end": 646.0,
            "seekable-ranges": [
                {"start": 540.0, "end": 644.0},
                {"start": 80.0, "end": 79.0},
                {"start": 300.5, "end": 510.0}
            ]
        });
        let paused = timeshift_window(&cache, 411.0).unwrap();
        assert_eq!(paused["cacheStart"], 300.5);
        assert_eq!(paused["cachedDuration"], 209.5);
        assert_eq!(paused["behindLive"], 99.0);
        let playing = timeshift_window(&cache, 645.0).unwrap();
        assert_eq!(playing["cacheStart"], 540.0);
        assert_eq!(playing["timePos"], 644.0);
        assert_eq!(playing["behindLive"], 0.0);
        assert_eq!(timeshift_window(&cache, 1.0).unwrap()["timePos"], 300.5);

        let old = json!({"cache-start": 17, "cache-end": 45});
        assert_eq!(timeshift_window(&old, 30.0).unwrap()["cachedDuration"], 28.0);
        for empty in [
            json!({"cache-end": 60000}), json!({"seekable-ranges": []}),
            json!({"seekable-ranges": [{"start": "invalid", "end": 200}]}), Value::Null,
        ] {
            assert!(timeshift_window(&empty, 4.0).is_none());
        }
    }

    #[test]
    fn rewind_caps_history_without_cutting_the_pause_reserve() {
        let key = "demuxer-donate-buffer";
        for url in ["https://tv.test/live.m3u8", "http://tv.test/1.ts?token=x"] {
            let args = ["--demuxer-max-bytes=268435456".into(), "--demuxer-max-back-bytes=268435456".into()];
            let opts = live_options(url, true, true, &args);
            assert_eq!(opts[key], "no");
            for untouched in ["demuxer-max-bytes", "demuxer-max-back-bytes", "cache-secs"] {
                assert!(!opts.contains_key(untouched));
            }
            assert!(!live_options(url, false, true, &args).contains_key(key));
            assert!(!live_options(url, true, false, &args).contains_key(key));
            for arg in ["--demuxer-donate-buffer=yes", "--no-demuxer-donate-buffer", "--cache=no", "--no-cache"] {
                assert!(!live_options(url, true, true, &[arg.into()]).contains_key(key));
            }
        }
    }

    #[test]
    fn short_reconnect_keeps_the_demuxer_only_for_direct_ts_with_rewind() {
        let ts = "http://nas.local/stream.TS?token=x";
        let transport = |url, live, enabled, args: &[String]| {
            let mut opts = live_options(url, live, enabled, args);
            tune_rewind_transport(&mut opts, url, enabled, args);
            opts
        };
        let tuned = transport(ts, true, true, &[]);
        assert_eq!(tuned["curl-enabled"], "no");
        assert!(tuned["stream-lavf-o"].as_str().unwrap().contains("reconnect_at_eof=1"));
        assert!(!tuned.contains_key("demuxer-max-back-bytes"));
        for options in [
            transport(ts, false, true, &[]),
            transport(ts, true, false, &[]),
            transport("https://tv.test/live.m3u8?file=.ts", true, true, &[]),
            transport("file:///movie.ts", true, true, &[]),
            transport(ts, true, true, &["--stream-lavf-o=user_agent=test".into()]),
            transport(ts, true, true, &["--curl-enabled=yes".into()]),
            transport(ts, true, true, &["--http-proxy=http://proxy.test".into()]),
            transport(ts, true, true, &["--cache=no".into()]),
        ] {
            assert!(!options.contains_key("stream-lavf-o"));
            assert!(!options.contains_key("curl-enabled"));
        }
    }

    #[test]
    fn only_rtp_gets_the_transport_stream_hint() {
        let rtp = "rtp://@239.255.42.42:1234?localaddr=127.0.0.1";
        for url in [rtp, "RTP://239.255.42.42:1234"] {
            let opts = live_options(url, true, true, &[]);
            assert_eq!(opts.len(), 1);
            assert_eq!(opts["demuxer-lavf-format"], "mpegts");
        }
        for arg in ["--demuxer=lavf", "--demuxer-lavf-format=rtp"] {
            assert!(live_options(rtp, true, false, &[arg.into()]).is_empty());
        }
        for url in ["rtsp://host/stream", "udp://@239.255.42.42:1234", "https://tv.test/?rtp://a"] {
            assert!(live_options(url, true, true, &[]).is_empty());
        }
    }

    #[test]
    fn live_tuning_is_scoped_to_network_channels() {
        let ts = "https://example.test/stream.TS?token=.m3u8";
        assert!(live_options(ts, false, false, &[]).is_empty());
        assert!(live_options("file:///movie.ts", true, false, &[]).is_empty());
        assert!(live_options("https://example.test/movie.mp4?a=.ts", true, false, &[]).is_empty());
        let enabled = live_options(ts, true, true, &[]);
        assert_eq!(enabled["ytdl"], "no");
        assert_eq!(enabled["demuxer-lavf-analyzeduration"], "0.25");
        let hls = live_options("http://example.test/live.m3u8", true, false, &[]);
        assert_eq!(hls["demuxer-lavf-analyzeduration"], "0.5");
        assert_eq!(hls["ytdl"], "no");
        for arg in ["--ytdl=yes", "--no-ytdl", "--ytdl-format=best", "--ytdl-raw-options=verbose=",
                    "--script-opts-append=ytdl_hook-try_ytdl_first=yes"] {
            assert!(!live_options(ts, true, true, &[arg.into()]).contains_key("ytdl"));
        }
        assert!(live_options("https://example.test/watch?v=clip.ts", true, true, &[]).is_empty());
        assert_eq!(hls["demuxer-max-back-bytes"], "0");
        assert!(!live_options(ts, true, false, &["--demuxer-max-back-bytes=4MiB".into()])
            .contains_key("demuxer-max-back-bytes"));
        assert_eq!(hls["cache-secs"], "30");
        assert!(live_options(ts, true, false, &[
            "--cache-secs=90".into(), "--demuxer-lavf-probesize=2MiB".into(),
        ]).is_empty());
    }
}
