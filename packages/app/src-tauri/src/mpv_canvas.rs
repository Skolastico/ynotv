//! In-process libmpv Software Rendering & Canvas Streaming for Multiview
//! Renders decoded frames to offscreen RGBA buffers and streams them via Tauri IPC Channels
//! directly to in-DOM <canvas> elements, allowing full React overlay and context menu support.

use std::collections::HashMap;
use std::ffi::{c_void, CString};
use std::ptr;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::Duration;

use libmpv2::Mpv;
use libmpv2_sys::*;
use parking_lot::RwLock;
use serde_json::Value;
use tauri::ipc::{Channel, InvokeResponseBody};
use tauri::State;

const RENDER_UPDATE_FRAME: u64 = 1;

/// State for an active canvas streaming slot (2 through 16)
pub struct CanvasSlot {
    pub mpv: Arc<Mpv>,
    pub render_ctx: *mut mpv_render_context,
    pub running: Arc<AtomicBool>,
    pub target_width: Arc<RwLock<u32>>,
    pub target_height: Arc<RwLock<u32>>,
    /// Backpressure flag: true when the JS canvas has consumed the last frame
    /// and another frame may be sent. The render loop only sends while this is
    /// set, so the IPC channel can never queue more than one frame per slot —
    /// large-cell layouts (2x2) previously pushed full RGBA frames at 60Hz into
    /// an unbounded channel, growing memory to multiple GB when the JS main
    /// thread fell behind.
    pub acked: Arc<AtomicBool>,
    pub thread_handle: Option<thread::JoinHandle<()>>,
}

unsafe impl Send for CanvasSlot {}
unsafe impl Sync for CanvasSlot {}

// Always join before freeing the raw context. This includes a replacement that
// races a previous start as well as an explicit stop or application shutdown.
impl Drop for CanvasSlot {
    fn drop(&mut self) {
        self.running.store(false, Ordering::Release);
        if let Some(worker) = self.thread_handle.take() {
            let _ = worker.join();
        }
        if !self.render_ctx.is_null() {
            unsafe { mpv_render_context_free(self.render_ctx); }
            self.render_ctx = ptr::null_mut();
        }
        let _ = self.mpv.command("stop", &[]);
    }
}

#[derive(Default)]
pub struct CanvasMultiviewState {
    pub slots: Arc<Mutex<HashMap<u8, CanvasSlot>>>,
}

impl CanvasMultiviewState {
    pub fn new() -> Self {
        Self {
            slots: Arc::new(Mutex::new(HashMap::new())),
        }
    }
}

/// Helper to configure and create an in-process libmpv instance for offscreen canvas rendering
pub fn create_canvas_mpv_instance(slot_id: u8) -> Result<(Mpv, *mut mpv_render_context), String> {
    let mpv = Mpv::with_initializer(|init| {
        let _ = init.set_property("terminal", "no");
        let _ = init.set_property("msg-level", "all=error");
        let _ = init.set_property("force-window", "no");
        let _ = init.set_property("vo", "libmpv");
        let _ = init.set_property("hwdec", "auto-safe");
        let _ = init.set_property("audio-client-name", format!("ynotv-canvas-slot-{}", slot_id).as_str());
        let _ = init.set_property("idle", "yes");
        let _ = init.set_property("keep-open", "yes");
        let _ = init.set_property("demuxer-max-bytes", "24MiB");
        let _ = init.set_property("demuxer-max-back-bytes", "2MiB");
        let _ = init.set_property("cache-secs", "6");
        let _ = init.set_property("keepaspect", "no");
        // Low-latency profile for the small secondary windows: the canvas path
        // is software-rendered on the CPU, so cheap scalers and no dithering /
        // peak analysis keep per-frame cost down. Bilinear is visually fine at
        // slot sizes; hdr-compute-peak is off so HDR peak analysis never runs
        // even if tonemapping args are later injected into the slots.
        let _ = init.set_property("scale", "bilinear");
        let _ = init.set_property("cscale", "bilinear");
        let _ = init.set_property("dscale", "bilinear");
        let _ = init.set_property("dither", "no");
        let _ = init.set_property("deband", "no");
        let _ = init.set_property("interpolation", "no");
        let _ = init.set_property("hdr-compute-peak", "no");
        let _ = init.set_property("mute", "yes");
        Ok(())
    }).map_err(|e| format!("Failed to create mpv instance: {}", e))?;

    // Create software render context with standard SW rendering
    let mut render_ctx: *mut mpv_render_context = ptr::null_mut();
    let api_type_sw = CString::new("sw").map_err(|e| e.to_string())?;

    let mut params = [
        mpv_render_param {
            type_: mpv_render_param_type_MPV_RENDER_PARAM_API_TYPE,
            data: api_type_sw.as_ptr() as *mut c_void,
        },
        mpv_render_param {
            type_: mpv_render_param_type_MPV_RENDER_PARAM_INVALID,
            data: ptr::null_mut(),
        },
    ];

    let res = unsafe { mpv_render_context_create(&mut render_ctx, mpv.ctx.as_ptr(), params.as_mut_ptr()) };
    if res < 0 || render_ctx.is_null() {
        return Err(format!("mpv_render_context_create failed with code {}", res));
    }

    Ok((mpv, render_ctx))
}

#[tauri::command]
pub async fn multiview_canvas_start(
    slot_id: u8,
    url: String,
    user_agent: Option<String>,
    width: u32,
    height: u32,
    channel: Channel<InvokeResponseBody>,
    state: State<'_, CanvasMultiviewState>,
) -> Result<(), String> {
    if !(2..=16).contains(&slot_id) {
        return Err("Invalid multiview slot".into());
    }
    log::debug!("[CanvasMultiview] Starting slot {} with resolution {}x{}", slot_id, width, height);

    // Never block the ACK and resize paths of other cells during teardown.
    let old = state.slots.lock().unwrap().remove(&slot_id);
    drop(old);

    // Ensure even dimensions aligned for SIMD. The slots are secondary views
    // (small cells in a grid), so cap the offscreen render resolution at 720p —
    // rendering them any larger multiplies per-frame IPC bytes without visible
    // benefit and is what pushes 2x2 multiview (large cells) into unbounded
    // channel buffering / multi-GB memory growth.
    let width = if width == 0 { 640 } else { ((width.min(1280) + 1) & !1).max(64) };
    let height = if height == 0 { 360 } else { ((height.min(720) + 1) & !1).max(64) };

    let (mpv_instance, render_ctx) = create_canvas_mpv_instance(slot_id)?;
    let mpv = Arc::new(mpv_instance);

    if let Some(ua) = user_agent.as_deref().filter(|v| !v.is_empty() && !v.contains(['\r', '\n'])) {
        let _ = mpv.set_property("user-agent", ua);
    }
    #[cfg(windows)]
    if crate::mpv_windows::is_rtp(&url) {
        let _ = mpv.set_property("demuxer-lavf-format", "mpegts");
    }
    if let Err(e) = mpv.command("loadfile", &[&url, "replace"]) {
        unsafe { mpv_render_context_free(render_ctx); }
        return Err(format!("Failed to open canvas slot {}: {}", slot_id, e));
    }

    let running = Arc::new(AtomicBool::new(true));
    let target_width = Arc::new(RwLock::new(width));
    let target_height = Arc::new(RwLock::new(height));
    let acked = Arc::new(AtomicBool::new(true));

    let run_flag = running.clone();
    let tw = target_width.clone();
    let th = target_height.clone();
    let ack_flag = acked.clone();
    let r_ctx_usize = render_ctx as usize;

    // Background render worker thread
    let thread_handle = thread::spawn(move || {
        let r_ctx = r_ctx_usize as *mut mpv_render_context;
        let sw_format = CString::new("rgb0").unwrap();
        
        let mut cur_w = 0u32;
        let mut cur_h = 0u32;
        let mut stride = 0usize;
        let mut pixel_buf: Vec<u8> = Vec::new();
        const PIXELS: usize = 32; // preserve the allocator alignment for software rendering

        while run_flag.load(Ordering::Acquire) {
            let req_w = (*tw.read() + 1) & !1;
            let req_h = (*th.read() + 1) & !1;

            if req_w != cur_w || req_h != cur_h {
                cur_w = req_w.max(64);
                cur_h = req_h.max(64);
                stride = (cur_w * 4) as usize;
                let buf_size = stride * (cur_h as usize);
                // Extra padding to prevent any SIMD overruns
                pixel_buf.resize(PIXELS + buf_size + 1024, 0);
                // Place the 8-byte wire header immediately before the image.
                pixel_buf[PIXELS - 8..PIXELS - 4].copy_from_slice(&cur_w.to_le_bytes());
                pixel_buf[PIXELS - 4..PIXELS].copy_from_slice(&cur_h.to_le_bytes());
            }

            if cur_w > 0 && cur_h > 0 && !r_ctx.is_null() {
                // Backpressure: only render+send while the JS canvas has consumed
                // the previous frame (ack_flag). Frames that arrive while a send is
                // in flight are dropped on the floor — the newest one wins — so the
                // channel stays bounded to a single in-flight frame and the slot
                // auto-throttles to whatever rate the main thread can actually
                // consume (60 FPS when idle, lower when React is busy).
                if ack_flag.swap(false, Ordering::AcqRel) {
                    let flags = unsafe { mpv_render_context_update(r_ctx) };
                    if (flags & RENDER_UPDATE_FRAME) != 0 {
                        let mut sw_size: [i32; 2] = [cur_w as i32, cur_h as i32];
                        let mut sw_stride: usize = stride;

                        let mut render_params = [
                            mpv_render_param {
                                type_: mpv_render_param_type_MPV_RENDER_PARAM_SW_SIZE,
                                data: sw_size.as_mut_ptr() as *mut c_void,
                            },
                            mpv_render_param {
                                type_: mpv_render_param_type_MPV_RENDER_PARAM_SW_FORMAT,
                                data: sw_format.as_ptr() as *mut c_void,
                            },
                            mpv_render_param {
                                type_: mpv_render_param_type_MPV_RENDER_PARAM_SW_STRIDE,
                                data: &mut sw_stride as *mut _ as *mut c_void,
                            },
                            mpv_render_param {
                                type_: mpv_render_param_type_MPV_RENDER_PARAM_SW_POINTER,
                                data: pixel_buf[PIXELS..].as_mut_ptr() as *mut c_void,
                            },
                            mpv_render_param {
                                type_: mpv_render_param_type_MPV_RENDER_PARAM_INVALID,
                                data: ptr::null_mut(),
                            },
                        ];

                        let render_res = unsafe { mpv_render_context_render(r_ctx, render_params.as_mut_ptr()) };
                        if render_res >= 0 {
                            let end = PIXELS + stride * cur_h as usize;
                            // rgb0 has undefined alpha. ImageData needs opaque pixels.
                            for pixel in pixel_buf[PIXELS..end].chunks_exact_mut(4) {
                                pixel[3] = 255;
                            }

                            // One owned copy per frame. No second persistent RGBA buffer.
                            let bytes = pixel_buf[PIXELS - 8..end].to_vec();
                            if let Err(e) = channel.send(InvokeResponseBody::Raw(bytes)) {
                                log::debug!("[CanvasMultiview] Channel closed: {}", e);
                                break;
                            }
                        } else {
                            ack_flag.store(true, Ordering::Release);
                        }
                    } else {
                        // No new frame this poll — restore the send permission so a
                        // frame arriving on the next poll isn't gated behind the ack
                        // of a frame that was never sent.
                        ack_flag.store(true, Ordering::Release);
                    }
                }
            }

            thread::sleep(Duration::from_millis(16)); // ~60 FPS update check
        }
    });

    let replaced = state.slots.lock().unwrap().insert(
        slot_id,
        CanvasSlot {
            mpv,
            render_ctx,
            running,
            target_width,
            target_height,
            acked,
            thread_handle: Some(thread_handle),
        },
    );
    drop(replaced);

    Ok(())
}

/// Called by the JS canvas after it has drawn a frame; releases the backpressure
/// gate so the render loop can send the next one.
#[tauri::command]
pub async fn multiview_canvas_ack(
    slot_id: u8,
    state: State<'_, CanvasMultiviewState>,
) -> Result<(), String> {
    let lock = state.slots.lock().unwrap();
    if let Some(slot) = lock.get(&slot_id) {
        slot.acked.store(true, Ordering::Release);
    }
    Ok(())
}

#[tauri::command]
pub async fn multiview_canvas_stop(
    slot_id: u8,
    state: State<'_, CanvasMultiviewState>,
) -> Result<(), String> {
    let slot = state.slots.lock().unwrap().remove(&slot_id);
    drop(slot);
    Ok(())
}

#[tauri::command]
pub async fn multiview_canvas_resize(
    slot_id: u8,
    width: u32,
    height: u32,
    state: State<'_, CanvasMultiviewState>,
) -> Result<(), String> {
    let lock = state.slots.lock().unwrap();
    if let Some(slot) = lock.get(&slot_id) {
        // Keep the same 720p cap as multiview_canvas_start so a resize can never
        // balloon the slot back into the multi-GB channel-buffering territory.
        let w = ((width.min(1280) + 1) & !1).max(64);
        let h = ((height.min(720) + 1) & !1).max(64);
        *slot.target_width.write() = w;
        *slot.target_height.write() = h;
    }
    Ok(())
}

#[tauri::command]
pub async fn multiview_canvas_set_property(
    slot_id: u8,
    property: String,
    value: Value,
    state: State<'_, CanvasMultiviewState>,
) -> Result<(), String> {
    let lock = state.slots.lock().unwrap();
    if let Some(slot) = lock.get(&slot_id) {
        match value {
            Value::Bool(b) => {
                let _ = slot.mpv.set_property(&property, b);
            }
            Value::Number(n) => {
                if let Some(i) = n.as_i64() {
                    let _ = slot.mpv.set_property(&property, i);
                } else if let Some(f) = n.as_f64() {
                    let _ = slot.mpv.set_property(&property, f);
                }
            }
            Value::String(s) => {
                let _ = slot.mpv.set_property(&property, s.as_str());
            }
            _ => {}
        }
    }
    Ok(())
}

#[tauri::command]
pub async fn multiview_canvas_stop_all(
    state: State<'_, CanvasMultiviewState>,
) -> Result<(), String> {
    let slots = std::mem::take(&mut *state.slots.lock().unwrap());
    drop(slots);
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_create_and_destroy_canvas_mpv() {
        let (mpv, render_ctx) = create_canvas_mpv_instance(2).expect("create canvas instance");
        assert!(!render_ctx.is_null());
        let _ = mpv.command("stop", &[]);
        unsafe {
            mpv_render_context_free(render_ctx);
        }
    }

    #[test]
    fn test_render_frame_to_buffer() {
        let (mpv, render_ctx) = create_canvas_mpv_instance(3).expect("create canvas instance");
        assert!(!render_ctx.is_null());

        let cur_w = 640u32;
        let cur_h = 360u32;
        let stride = (cur_w * 4) as usize;
        let buf_size = stride * (cur_h as usize);
        let mut pixel_buf = vec![0u8; buf_size + 1024];
        let sw_format = CString::new("rgb0").unwrap();

        let mut sw_size: [i32; 2] = [cur_w as i32, cur_h as i32];
        let mut sw_stride: usize = stride;

        let mut render_params = [
            mpv_render_param {
                type_: mpv_render_param_type_MPV_RENDER_PARAM_SW_SIZE,
                data: sw_size.as_mut_ptr() as *mut c_void,
            },
            mpv_render_param {
                type_: mpv_render_param_type_MPV_RENDER_PARAM_SW_FORMAT,
                data: sw_format.as_ptr() as *mut c_void,
            },
            mpv_render_param {
                type_: mpv_render_param_type_MPV_RENDER_PARAM_SW_STRIDE,
                data: &mut sw_stride as *mut _ as *mut c_void,
            },
            mpv_render_param {
                type_: mpv_render_param_type_MPV_RENDER_PARAM_SW_POINTER,
                data: pixel_buf.as_mut_ptr() as *mut c_void,
            },
            mpv_render_param {
                type_: mpv_render_param_type_MPV_RENDER_PARAM_INVALID,
                data: ptr::null_mut(),
            },
        ];

        let render_res = unsafe { mpv_render_context_render(render_ctx, render_params.as_mut_ptr()) };
        assert!(render_res >= 0 || render_res == -1);

        let _ = mpv.command("stop", &[]);
        unsafe {
            mpv_render_context_free(render_ctx);
        }
    }
}
