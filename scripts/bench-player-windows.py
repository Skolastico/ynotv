"""Measure the Windows mpv sidecar in a hidden parent window, not the whole Tauri app.

Run from the repo root with Python 3 and psutil. The default source is a local
silent 720p MPEG-TS fixture. Only live (Caltrans) and swiss (143b.ch) go online.
A is the original baseline, B the earlier live policy, C the TV Link release.
D tests direct IPTV, pipelined observation and no extractor on the initial tune.
Use --mode missing to time terminal failures on local TS and HLS URLs (HTTP 404).
Use --mode hls for matched local 1080p/2160p changes with a fixed delay per HTTP request.
With C or D use --profile balanced or performance to exercise the newer efficiency settings.
--gpu uses per-process Windows PDH engine utilization, not aggregate adapter load.
P models C on the next tune after repeated starvation on the same origin.
Use --timeshift for the 256 MiB rewind configuration. The Swiss camera is video only.
"""
import argparse
import collections
import ctypes
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
import msvcrt
import os
from pathlib import Path
import queue
import re
import statistics
import subprocess
import tempfile
import threading
import urllib.parse
import urllib.request
from time import perf_counter as now, sleep, time_ns

import psutil

from windows_gpu import GPU, summarize

PROPERTIES = (
    "pause", "volume", "mute", "time-pos", "duration", "demuxer-cache-state",
    "paused-for-cache", "core-idle", "vid", "video-format", "eof-reached",
)
# Caltrans district 3 camera list, https://cwwp2.dot.ca.gov/closed-circuit-television-cameras.html
CAMERAS = [
    f"https://wzmedia.dot.ca.gov/D3/5_{name}.stream/playlist.m3u8"
    for name in ("Pocket_Rd_OC_SAC5_SB", "Florin_Rd_SAC5_MD")
]


def parent_window(result, width, height):
    user = ctypes.windll.user32
    user.CreateWindowExW.restype = ctypes.c_void_p
    hwnd = user.CreateWindowExW(0, "STATIC", "Player test", 0x80000000,
                                0, 0, width, height, None, None, None, None)
    result.put(hwnd)
    msg = ctypes.create_string_buffer(100)
    while user.GetMessageW(msg, None, 0, 0) > 0:
        user.TranslateMessage(msg)
        user.DispatchMessageW(msg)


class Player:
    def __init__(self, exe, hwnd, policy, timeshift=False, gpu=False, profile='default'):
        self.policy = policy
        self.timeshift = timeshift
        self.gpu = None
        self.profile = profile
        flags = []
        if profile in ("previous-performance", "performance"):
            flags = ["--scale=bilinear", "--cscale=bilinear", "--dscale=bilinear", "--dither=no",
                     "--deband=no", "--vd-lavc-fast=yes", "--interpolation=no", "--hdr-compute-peak=no"]
        pipe = rf"\\.\pipe\ynotv-bench-{os.getpid()}-{time_ns()}"
        started = now()
        self.process = subprocess.Popen([
            str(exe), "--no-config", "--mute=yes", "--idle=yes", "--keep-open=yes",
            "--no-osc", "--force-window=immediate", f"--wid={hwnd}", "--cache=yes",
            "--vo=gpu", "--hwdec=auto", "--demuxer-max-bytes=268435456",
            "--demuxer-max-back-bytes=268435456", f"--input-ipc-server={pipe}",
            "--msg-level=all=warn", *flags,
        ], creationflags=subprocess.CREATE_NO_WINDOW,
            stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        try:
            self.proc = psutil.Process(self.process.pid)
            if gpu:
                self.gpu = GPU(self.process.pid)
            if policy == "A":
                sleep(1)
            delay = 0.01
            while True:
                try:
                    self.file = open(pipe, "r+b", buffering=0)
                    break
                except OSError:
                    remaining = 3.5 - (now() - started)
                    if self.process.poll() is not None or remaining <= 0:
                        raise
                    sleep(min(remaining, 0.5 if policy == "A" else delay))
                    delay = min(0.08, delay * 2)
            self.handle = ctypes.c_void_p(msvcrt.get_osfhandle(self.file.fileno()))
            self.raw = b""
            self.messages = collections.deque()
            self.seq = 0
            self.reset()
            observers = []
            for index, name in enumerate(PROPERTIES, 1):
                if policy in "CDP" and not timeshift and name == "demuxer-cache-state":
                    continue
                observers.append(("observe_property", index, name))
            if policy == "D":
                self.batch(observers)
            else:
                for command in observers:
                    self.command(*command)
            print(json.dumps(dict(policy=policy, ready_ms=round((now()-started)*1000))), flush=True)
        except BaseException:
            self.close()
            raise

    def reset(self):
        self.t = now()
        self.events = collections.Counter()
        self.pauses = []
        self.restart = None
        self.error = False

    def receive(self, timeout):
        # A blocking read on a synchronous Windows pipe can also block writes.
        deadline = now() + timeout
        size = ctypes.c_ulong()
        while not self.messages:
            if not ctypes.windll.kernel32.PeekNamedPipe(
                    self.handle, None, 0, None, ctypes.byref(size), None):
                raise OSError("mpv disconnected")
            if size.value:
                records = (self.raw + self.file.read(size.value)).split(b"\n")
                self.raw = records.pop()
                self.messages.extend((now(), json.loads(line)) for line in records)
            elif now() > deadline:
                raise TimeoutError
            else:
                sleep(0.001)
        t, msg = self.messages.popleft()
        event = msg.get("event")
        if event == "property-change" and msg.get("data") is not None:
            self.events[msg["name"]] += 1
            if msg["name"] == "paused-for-cache":
                self.pauses.append((round(t-self.t, 3), msg["data"]))
        if event == "playback-restart" and self.restart is None:
            self.restart = t
        if event == "end-file" and msg.get("reason") == "error":
            self.error = True
        return msg

    def batch(self, commands):
        pending = set()
        lines = []
        for args in commands:
            self.seq += 1
            pending.add(self.seq)
            lines.append(json.dumps(dict(command=args, request_id=self.seq)))
        self.file.write(("\n".join(lines)+"\n").encode())
        deadline = now() + 6
        while pending:
            msg = self.receive(max(0, deadline - now()))
            request_id = msg.get("request_id")
            if request_id in pending:
                if msg["error"] != "success":
                    raise RuntimeError(msg["error"])
                pending.remove(request_id)
            if now() > deadline:
                raise TimeoutError("mpv command batch")

    def command(self, *args):
        self.seq += 1
        self.file.write(json.dumps(dict(command=args, request_id=self.seq)).encode()+b"\n")
        deadline = now() + 6
        while now() < deadline:
            msg = self.receive(deadline - now())
            if msg.get("request_id") == self.seq:
                if msg["error"] != "success" and args[0] != "get_property":
                    raise RuntimeError(msg["error"])
                return msg.get("data")
        raise TimeoutError(args[0])

    def sample(self, url, seconds):
        self.reset()
        if self.policy not in "CDP":
            self.command("set_property", "audio-delay", 0)
        if self.policy == "A":
            self.command("loadfile", url)
        else:
            options = {} if self.timeshift else {"cache-secs": "30"}
            if self.policy in "CDP":
                if not self.timeshift:
                    options["demuxer-max-back-bytes"] = "0"
                options.update({"audio-delay": "0",
                                "demuxer-lavf-analyzeduration": "0.25" if url.endswith(".ts") else "0.5"})
                if self.policy == "D":
                    options["ytdl"] = "no"
                if self.policy == "P":
                    options.update({"cache-pause-initial": "yes", "cache-pause-wait": "3.75"})
            elif url.endswith(".ts"):
                options["demuxer-lavf-analyzeduration"] = "0.5"
            if self.policy in "CD" and self.profile in ("balanced", "performance"):
                if not self.timeshift:
                    options["cache-secs"] = "18" if self.profile == "performance" else "24"
                if self.profile == "performance":
                    options.update({"hwdec-extra-frames": "4", "correct-downscaling": "no",
                                    "linear-downscaling": "no"})
            if options:
                self.command("loadfile", url, "replace", -1, options)
            else:
                self.command("loadfile", url)
        self.command("set_property", "pause", False)
        while self.restart is None and not self.error and now()-self.t < 17:
            try:
                self.receive(0.5)
            except TimeoutError:
                pass
        if self.restart is None:
            raise RuntimeError("No playback-restart received")
        gpu_start = self.gpu.read() if self.gpu else {}
        cpu = self.proc.cpu_times()
        started = now()
        memory = []
        next_sample = now()
        while now()-started < seconds:
            try:
                self.receive(0.05)
            except TimeoutError:
                pass
            if now() >= next_sample:
                memory.append(self.proc.memory_info().rss / 2**20)
                next_sample += 0.25
        end = self.proc.cpu_times()
        elapsed = now()-started
        gpu_end = self.gpu.read() if self.gpu else {}
        summary = dict(
            policy=self.policy, profile=self.profile, timeshift=self.timeshift, ms=round((self.restart-self.t)*1000),
            cpu=round(100*(end.user+end.system-cpu.user-cpu.system)/elapsed, 2),
            rss=round(statistics.mean(memory), 1), endRSS=round(memory[-1], 1),
            events=dict(self.events), stalls=self.pauses,
            dropped=self.command("get_property", "frame-drop-count"),
            hw=self.command("get_property", "hwdec-current"),
            width=self.command("get_property", "width"),
            height=self.command("get_property", "height"),
            peak=round(max(memory), 1),
            codec=self.command("get_property", "video-format"),
            pos=self.command("get_property", "time-pos"),
            cache=round(self.command("get_property", "demuxer-cache-duration") or 0, 1),
        )
        if self.gpu:
            summary.update(summarize(gpu_start, gpu_end, elapsed))
            summary['vo'] = self.command('get_property', 'current-vo')
            summary['out'] = [self.command('get_property', key) for key in ('osd-width','osd-height')]
        print(json.dumps(summary), flush=True)

    def missing(self, server, ext, timeout):
        """Time a terminal error independently of any app retry countdown."""
        self.reset()
        server.requests_seen = 0
        url = f"http://127.0.0.1:{server.server_port}/absent.{ext}"
        options = {"audio-delay": "0", "demuxer-lavf-analyzeduration": "0.25" if ext == "ts" else "0.5"}
        if self.policy == "D":
            options["ytdl"] = "no"
        peak = 0
        self.command("loadfile", url, "replace", -1, options)
        self.command("set_property", "pause", False)
        while not self.error and now()-self.t < timeout:
            try:
                self.receive(0.02)
            except TimeoutError:
                pass
            rss = 0
            for proc in self.proc.children(recursive=True):
                try:
                    rss += proc.memory_info().rss
                except psutil.Error:
                    pass
            peak = max(peak, rss)
        if not self.error:
            raise RuntimeError("Missing channel did not produce an end-file error")
        print(json.dumps(dict(policy=self.policy, ext=ext, ms=round((now()-self.t)*1000),
                              hits=server.requests_seen, helperMiB=round(peak/2**20, 2))), flush=True)
        if self.policy == "D" and server.requests_seen != 1:
            raise RuntimeError("Unexpected second request to unavailable IPTV channel")

    def close(self):
        try:
            if hasattr(self, "file"):
                self.file.write(b'{"command":["quit"]}\n')
            self.process.wait(3)
        except (OSError, subprocess.TimeoutExpired):
            self.process.kill()
            self.process.wait()
        finally:
            if self.gpu:
                self.gpu.close()
            if hasattr(self, "file"):
                self.file.close()


def local_transport(runtime, size):
    duration, bitrate, mux = {"720": (150, "4M", 5000000),
                              "1080": (72, "6M", 8000000),
                              "2160": (72, "16M", 20000000)}[size]
    resolution = {"720": "1280x720", "1080": "1920x1080", "2160": "3840x2160"}[size]
    path = Path(".cache/playback") / ("steady.ts" if size == "720" else f"test-{size}.ts")
    if not path.exists():
        path.parent.mkdir(parents=True, exist_ok=True)
        subprocess.run([
            str(runtime/"ffmpeg.exe"), "-nostdin", "-loglevel", "error", "-f", "lavfi",
            "-i", f"testsrc2=size={resolution}:rate=30", "-f", "lavfi", "-i",
            "anullsrc=channel_layout=stereo:sample_rate=48000", "-t", str(duration),
            "-c:v", "libx264", "-threads", "5", "-preset", "ultrafast", "-g", "30",
            "-b:v", bitrate, "-maxrate", bitrate, "-bufsize", bitrate, "-c:a", "aac",
            "-muxrate", str(mux), "-f", "mpegts", str(path),
        ], check=True, creationflags=subprocess.CREATE_NO_WINDOW)
    return path, duration


def local_server(runtime, mode, size):
    path, duration = local_transport(runtime, size)
    data = path.read_bytes()

    class Source(BaseHTTPRequestHandler):
        def log_message(self, *args):
            pass

        def do_GET(self):
            self.send_response(200)
            self.send_header("Content-Type", "video/mp2t")
            self.end_headers()
            start = now()
            chunk = 188 * 100
            try:
                for offset in range(0, len(data), chunk):
                    self.wfile.write(data[offset:offset+chunk])
                    target = (offset+chunk)*duration/len(data)
                    if mode == "stress":
                        target /= 1.12
                        if 18 < target < 20 or 42 < target < 45:
                            target = 20 if target < 20 else 45
                    if mode == "burst":
                        target /= 16
                    if mode == "jitter" and 5 < target < 12:
                        target = max(8 if target < 6.4 else 10 if target < 8 else 11.6, target)
                    sleep(max(0, start+target-now()))
            except OSError:
                pass  # the client changed channel

    server = ThreadingHTTPServer(("127.0.0.1", 0), Source)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    return server


def hls_server(runtime):
    """Same HLS segments in each run, independent of internet jitter and live-edge position."""
    assets = {}
    with tempfile.TemporaryDirectory(prefix="ynotv-hls-") as directory:
        folder = Path(directory)
        for size in ("1080", "2160"):
            source, _ = local_transport(runtime, size)
            subprocess.run([
                str(runtime/"ffmpeg.exe"), "-nostdin", "-loglevel", "error", "-i", str(source),
                "-t", "16", "-c", "copy", "-hls_time", "2", "-hls_list_size", "0",
                "-hls_segment_filename", str(folder/f"{size}-%d.ts"), str(folder/f"{size}.m3u8"),
            ], check=True, creationflags=subprocess.CREATE_NO_WINDOW)
        for file in folder.iterdir():
            assets["/" + file.name] = file.read_bytes()

    class Hls(BaseHTTPRequestHandler):
        def log_message(self, *args):
            pass

        def do_GET(self):
            payload = assets.get(self.path)
            if payload is None:
                self.send_error(404)
                return
            sleep(0.04)
            try:
                self.send_response(200)
                self.send_header("Content-Type", "application/vnd.apple.mpegurl"
                                 if self.path.endswith(".m3u8") else "video/mp2t")
                self.send_header("Content-Length", str(len(payload)))
                self.end_headers()
                self.wfile.write(payload)
            except OSError:
                pass  # the client changed channel

    server = ThreadingHTTPServer(("127.0.0.1", 0), Hls)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    return server


def missing_server():
    class Missing(BaseHTTPRequestHandler):
        def log_message(self, *args):
            pass

        def do_GET(self):
            self.server.requests_seen += 1
            self.send_error(404)

        do_HEAD = do_GET

    server = ThreadingHTTPServer(("127.0.0.1", 0), Missing)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    return server


def swiss_feeds():
    master = "https://live.143b.ch/cam/flux/ts:abr.m3u8"
    with urllib.request.urlopen(master, timeout=12) as response:
        playlist = response.read().decode()
    feeds = {int(width): urllib.parse.urljoin(master, url.strip())
             for width, url in re.findall(r'RESOLUTION=(\d+)x[^\n]*\n([^\n]+)', playlist)}
    return [feeds[1920], feeds[3840]]


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--mode", choices=["steady", "burst", "jitter", "live", "swiss", "stress", "missing", "hls"], default="steady")
    parser.add_argument("--size", choices=["720", "1080", "2160"], default="720")
    parser.add_argument("--order", type=str)
    parser.add_argument("--seconds", type=float)
    parser.add_argument("--count", type=int)
    parser.add_argument("--gpu", action="store_true", help="Collect per-process GPU engine counters with PDH")
    parser.add_argument("--window", nargs=2, type=int, default=(1280, 720))
    parser.add_argument("--timeshift", action="store_true")
    parser.add_argument("--runtime", type=Path, default=Path(".cache/win/runtime"))
    parser.add_argument("--profile", nargs="+", default=["default"],
                        choices=["default", "previous-performance", "balanced", "performance"])
    args = parser.parse_args()
    order, count, seconds = {
        "steady": ("ABBA", 4, 0.9), "burst": ("ABBA", 1, 8),
        "jitter": ("AB", 1, 16), "live": ("BA", 2, 20),
        "swiss": ("BC", 2, 180), "stress": ("BC", 1, 60),
        "missing": ("CDDC", 4, 12), "hls": ("CDDCDCCD", 11, 2),
    }[args.mode]
    order, count, seconds = args.order or order, args.count or count, args.seconds or seconds
    if not set(order) <= set("ABCDP") or seconds <= 0 or count <= 0:
        parser.error("Use A/B/C/D/P policies and positive durations and counts")
    result = queue.Queue()
    threading.Thread(target=parent_window, args=(result, args.window[0], args.window[1]), daemon=True).start()
    hwnd = result.get(timeout=5)
    if not hwnd:
        raise OSError("Could not create hidden parent window")
    server = None
    urls = CAMERAS
    if args.mode == "swiss":
        urls = swiss_feeds()
    elif args.mode == "hls":
        if seconds > 12:
            parser.error("Use up to 12 seconds per tune with the fixed 16-second HLS fixture")
        server = hls_server(args.runtime)
        urls = [f"http://127.0.0.1:{server.server_port}/{size}.m3u8" for size in (1080, 2160)]
    elif args.mode == "missing":
        if not set(order) <= set("CD"):
            parser.error("Use C/D policies for the missing-channel benchmark")
        server = missing_server()
    elif args.mode != "live":
        server = local_server(args.runtime, args.mode, args.size)
        urls = [f"http://127.0.0.1:{server.server_port}/{ch}.ts" for ch in ("a", "b")]
    try:
        for policy, profile in ((policy, profile) for policy in order for profile in args.profile):
            print(json.dumps(dict(profile=profile)), flush=True)
            player = Player(args.runtime/"mpv.exe", hwnd, policy, args.timeshift, args.gpu, profile)
            try:
                for index in range(count):
                    if args.mode == "missing":
                        player.missing(server, ("ts", "m3u8")[index % 2], seconds)
                    else:
                        player.sample(urls[index % 2], seconds)
            finally:
                player.close()
    finally:
        if server:
            server.shutdown()
            server.server_close()


if __name__ == "__main__":
    main()
