//! Windows radio visualizer. Opening mpv just registers the player. A visible
//! spectrum or waveform is the only reason to start WASAPI and the FFT.

use rustfft::{num_complex::Complex, Fft, FftPlanner};
use serde::Serialize;
use std::sync::{
    atomic::{AtomicBool, Ordering},
    mpsc, Arc, Mutex,
};
use std::time::Duration;
use tauri::{AppHandle, Emitter, Manager, Runtime};
use windows::core::{implement, Interface, HRESULT, PROPVARIANT};
use windows::Win32::Media::Audio::*;
use windows::Win32::System::Com::{CoInitializeEx, CoUninitialize, BLOB, COINIT_MULTITHREADED};
use windows::Win32::System::Variant::VT_BLOB;

#[derive(Default)]
pub struct AudioCaptureState(Mutex<Capture>);

#[derive(Default)]
struct Capture {
    player: Option<u32>,
    visible: bool,
    worker: Option<(u32, Arc<AtomicBool>)>,
}

impl Capture {
    // Give each worker its own cancellation flag. A quick radio → TV → radio
    // switch must never revive the previous worker or block on COM activation.
    fn reconcile(&mut self) -> Option<(u32, Arc<AtomicBool>)> {
        let wanted = self.player.filter(|_| self.visible);
        if self.worker.as_ref().map(|(pid, _)| *pid) == wanted {
            return None;
        }
        if let Some((_, running)) = self.worker.take() {
            running.store(false, Ordering::Release);
        }
        let pid = wanted?;
        let running = Arc::new(AtomicBool::new(true));
        self.worker = Some((pid, running.clone()));
        Some((pid, running))
    }

    fn remove_player(&mut self, pid: u32) {
        if self.player == Some(pid) {
            self.player = None;
            self.reconcile();
        }
    }
}

impl Drop for Capture {
    fn drop(&mut self) {
        if let Some((_, running)) = self.worker.take() {
            running.store(false, Ordering::Release);
        }
    }
}

impl AudioCaptureState {
    pub fn set_player<R: Runtime>(&self, app: &AppHandle<R>, pid: u32) {
        self.update(app, |capture| capture.player = Some(pid));
    }

    pub fn clear_player(&self, pid: u32) {
        self.0.lock().unwrap().remove_player(pid);
    }

    fn update<R: Runtime>(&self, app: &AppHandle<R>, change: impl FnOnce(&mut Capture)) {
        let mut capture = self.0.lock().unwrap();
        change(&mut capture);
        let Some((pid, running)) = capture.reconcile() else { return };
        let app = app.clone();
        let result = std::thread::Builder::new().name("radio-spectrum".into()).spawn(move || {
            // Keep every WASAPI interface on the same thread, including Drop.
            if unsafe { CoInitializeEx(None, COINIT_MULTITHREADED) }.is_err() {
                return;
            }
            if let Err(error) = run_capture(pid, &running, |frame| {
                let _ = app.emit_to("main", "audio-spectrum-data", frame);
            }) {
                log::debug!("[Radio] Process loopback unavailable: {error}");
            }
            unsafe { CoUninitialize() };
        });
        if let Err(error) = result {
            capture.worker = None;
            log::warn!("[Radio] Could not start visualizer: {error}");
        }
    }
}

#[tauri::command]
pub fn set_visualizer_active(window: tauri::WebviewWindow, active: bool) {
    if window.label() == "main" {
        window.state::<AudioCaptureState>().update(window.app_handle(), |c| c.visible = active);
    }
}

const FFT_SIZE: usize = 1024;
const BINS: usize = 64;
const RATE: u32 = 44_100;

#[derive(Serialize, Clone)]
struct Frame<'a> {
    bins: &'a [f32],
    wave: &'a [f32],
}

struct Spectrum {
    fft: Arc<dyn Fft<f32>>,
    scratch: Vec<Complex<f32>>,
    input: Vec<Complex<f32>>,
    window: Vec<f32>,
    bands: Vec<(usize, usize, f32)>,
    samples: [f32; FFT_SIZE],
    bins: [f32; BINS],
}

impl Spectrum {
    fn new() -> Self {
        let fft = FftPlanner::new().plan_fft_forward(FFT_SIZE);
        let window = (0..FFT_SIZE).map(|i| {
            0.5 * (1.0 - (std::f32::consts::TAU * i as f32 / (FFT_SIZE - 1) as f32).cos())
        }).collect();
        let bin = |i: usize| {
            30.0 * (14_000.0 / 30.0f32).powf(i as f32 / BINS as f32) * FFT_SIZE as f32 / RATE as f32
        };
        let bands = (0..BINS).map(|i| {
            let from = (bin(i).floor() as usize).clamp(1, FFT_SIZE / 2 - 1);
            let to = (bin(i + 1).ceil() as usize).clamp(from + 1, FFT_SIZE / 2);
            (from, to, i as f32 / (BINS - 1) as f32 * 10.0)
        }).collect();
        Self {
            scratch: vec![Complex::default(); fft.get_inplace_scratch_len()],
            fft,
            input: vec![Complex::default(); FFT_SIZE],
            window,
            bands,
            samples: [0.0; FFT_SIZE],
            bins: [0.0; BINS],
        }
    }

    fn push(&mut self, frames: usize, stereo: Option<&[i16]>) {
        let count = frames.min(FFT_SIZE);
        self.samples.copy_within(count.., 0);
        let tail = &mut self.samples[FFT_SIZE - count..];
        if let Some(interleaved) = stereo {
            let stereo = &interleaved[interleaved.len() - 2 * count..];
            for (dest, pair) in tail.iter_mut().zip(stereo.chunks_exact(2)) {
                *dest = (pair[0] as f32 + pair[1] as f32) / 65536.0;
            }
        } else {
            tail.fill(0.0);
        }
    }

    fn frame(&mut self) -> Frame<'_> {
        for (i, sample) in self.input.iter_mut().enumerate() {
            *sample = Complex::new(self.samples[i] * self.window[i], 0.0);
        }
        self.fft.process_with_scratch(&mut self.input, &mut self.scratch);
        for (i, &(from, to, tilt)) in self.bands.iter().enumerate() {
            let power = self.input[from..to].iter().map(|x| x.norm_sqr()).fold(0.0f32, f32::max);
            let db = 20.0 * (power.sqrt() / FFT_SIZE as f32 + 1e-6).log10();
            self.bins[i] = ((db + tilt + 65.0) / 65.0).clamp(0.0, 1.0).powf(1.5);
        }
        Frame { bins: &self.bins, wave: &self.samples[FFT_SIZE - BINS..] }
    }
}

fn run_capture(
    pid: u32,
    running: &AtomicBool,
    mut emit: impl FnMut(Frame<'_>),
) -> Result<(), String> {
    let client = activate_player(pid)?;
    if !running.load(Ordering::Acquire) {
        return Ok(());
    }

    // Fixed stereo PCM, as in Microsoft's ApplicationLoopback sample. The
    // virtual process endpoint may not implement GetMixFormat.
    let format = WAVEFORMATEX {
        wFormatTag: WAVE_FORMAT_PCM as u16,
        nChannels: 2,
        nSamplesPerSec: RATE,
        nAvgBytesPerSec: RATE * 4,
        nBlockAlign: 4,
        wBitsPerSample: 16,
        cbSize: 0,
    };
    let stream: IAudioCaptureClient = unsafe {
        client.Initialize(AUDCLNT_SHAREMODE_SHARED, AUDCLNT_STREAMFLAGS_LOOPBACK,
            1_000_000, 0, &format, None).map_err(|e| e.to_string())?;
        client.GetService().map_err(|e| e.to_string())?
    };
    let mut spectrum = Spectrum::new();
    unsafe { client.Start().map_err(|e| e.to_string())? };
    let result = (|| -> windows::core::Result<()> {
        while running.load(Ordering::Acquire) {
            let mut fresh = false;
            while running.load(Ordering::Acquire) && unsafe { stream.GetNextPacketSize()? } > 0 {
                let (mut data, mut frames, mut flags) = (std::ptr::null_mut(), 0, 0);
                unsafe { stream.GetBuffer(&mut data, &mut frames, &mut flags, None, None)? };
                if frames == 0 { break; }
                let stereo = if flags & AUDCLNT_BUFFERFLAGS_SILENT.0 as u32 != 0 || data.is_null() {
                    None
                } else {
                    // WASAPI owns this buffer until ReleaseBuffer. The format
                    // above requests exactly two i16 samples per frame.
                    Some(unsafe { std::slice::from_raw_parts(data.cast::<i16>(), frames as usize * 2) })
                };
                spectrum.push(frames as usize, stereo);
                unsafe { stream.ReleaseBuffer(frames)? };
                fresh = true;
            }
            if fresh && running.load(Ordering::Acquire) {
                emit(spectrum.frame());
            }
            std::thread::sleep(Duration::from_millis(16));
        }
        Ok(())
    })();
    unsafe { let _ = client.Stop(); }
    result.map_err(|e| e.to_string())
}

#[implement(IActivateAudioInterfaceCompletionHandler)]
struct Activation(mpsc::Sender<()>);

impl IActivateAudioInterfaceCompletionHandler_Impl for Activation_Impl {
    fn ActivateCompleted(
        &self,
        _: Option<&IActivateAudioInterfaceAsyncOperation>,
    ) -> windows::core::Result<()> {
        let _ = self.0.send(());
        Ok(())
    }
}

fn activate_player(pid: u32) -> Result<IAudioClient, String> {
    // Listen only to our player. If process loopback isn't available the
    // canvas already has a fallback, so never open the system-wide mix.
    let params = AUDIOCLIENT_ACTIVATION_PARAMS {
        ActivationType: AUDIOCLIENT_ACTIVATION_TYPE_PROCESS_LOOPBACK,
        Anonymous: AUDIOCLIENT_ACTIVATION_PARAMS_0 {
            ProcessLoopbackParams: AUDIOCLIENT_PROCESS_LOOPBACK_PARAMS {
                TargetProcessId: pid,
                ProcessLoopbackMode: PROCESS_LOOPBACK_MODE_INCLUDE_TARGET_PROCESS_TREE,
            },
        },
    };
    // A borrowed VT_BLOB PROPVARIANT. The pointer refers to our stack, so it
    // must not be handed to the owned PROPVARIANT destructor.
    #[repr(C)]
    struct BlobVariant {
        vt: u16,
        reserved: [u16; 3],
        blob: BLOB,
    }
    let variant = BlobVariant {
        vt: VT_BLOB.0,
        reserved: [0; 3],
        blob: BLOB {
            cbSize: std::mem::size_of_val(&params) as u32,
            pBlobData: std::ptr::addr_of!(params).cast_mut().cast(),
        },
    };
    let (tx, rx) = mpsc::channel();
    let handler: IActivateAudioInterfaceCompletionHandler = Activation(tx).into();
    let operation = unsafe {
        ActivateAudioInterfaceAsync(
            VIRTUAL_AUDIO_DEVICE_PROCESS_LOOPBACK,
            &IAudioClient::IID,
            Some(std::ptr::addr_of!(variant).cast::<PROPVARIANT>()),
            &handler,
        )
    }.map_err(|e| e.to_string())?;
    rx.recv_timeout(Duration::from_secs(3)).map_err(|e| e.to_string())?;
    let (mut result, mut unknown) = (HRESULT(0), None);
    unsafe { operation.GetActivateResult(&mut result, &mut unknown) }.map_err(|e| e.to_string())?;
    result.ok().map_err(|e| e.to_string())?;
    unknown.ok_or("Missing audio client")?.cast().map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn tv_never_starts_capture_and_a_retired_radio_worker_cannot_resume() {
        let mut capture = Capture::default();
        capture.player = Some(11);
        assert!(capture.reconcile().is_none());
        capture.visible = true;
        let (pid, first) = capture.reconcile().unwrap();
        assert_eq!(pid, 11);
        assert!(capture.reconcile().is_none());
        capture.visible = false;
        assert!(capture.reconcile().is_none());
        assert!(!first.load(Ordering::Acquire));
        capture.visible = true;
        let (_, second) = capture.reconcile().unwrap();
        assert!(!first.load(Ordering::Acquire));
        capture.player = Some(22);
        let (pid, third) = capture.reconcile().unwrap();
        assert_eq!(pid, 22);
        assert!(!second.load(Ordering::Acquire));
        capture.remove_player(11);
        assert!(third.load(Ordering::Acquire));
        capture.remove_player(22);
        assert!(!third.load(Ordering::Acquire));
        assert!(capture.reconcile().is_none());
    }

    #[test]
    fn spectrum_reuses_the_latest_samples_and_resets_on_silence() {
        let mut fft = Spectrum::new();
        let tone: Vec<_> = (0..FFT_SIZE * 3).flat_map(|i| {
            let sample = ((i as f32 * std::f32::consts::TAU * 440.0 / RATE as f32).sin() * 24000.0) as i16;
            [sample, sample]
        }).collect();
        fft.push(tone.len() / 2, Some(&tone));
        let frame = fft.frame();
        assert_eq!(frame.bins.len(), BINS);
        let peak = frame.bins.iter().enumerate().max_by(|a, b| a.1.total_cmp(b.1)).unwrap();
        assert!((26..=29).contains(&peak.0) && *peak.1 > 0.6);
        assert_eq!(frame.wave[BINS - 1], *tone.last().unwrap() as f32 / 32768.0);
        fft.push(2, Some(&[16384, -16384, 16384, 0]));
        assert_eq!(fft.frame().wave[BINS - 2..], [0.0, 0.25]);
        fft.push(FFT_SIZE, None);
        let quiet = fft.frame();
        assert_eq!(quiet.bins, &[0.0; BINS]);
        assert_eq!(quiet.wave, &[0.0; BINS]);
    }

    #[test]
    #[ignore = "requires Windows process loopback support and an audio endpoint"]
    fn process_loopback_opens_for_this_test_process_only() {
        let result = std::thread::spawn(|| {
            unsafe { CoInitializeEx(None, COINIT_MULTITHREADED).ok().unwrap() };
            let running = AtomicBool::new(true);
            let start = std::time::Instant::now();
            let mut frames = 0;
            let result = std::thread::scope(|scope| {
                let flag = &running;
                let timeout = scope.spawn(move || {
                    std::thread::park_timeout(Duration::from_secs(5));
                    flag.store(false, Ordering::Release);
                });
                let result = run_capture(std::process::id(), &running, |frame| {
                    assert_eq!(frame.bins.len(), BINS);
                    frames += 1;
                    if frames >= 8 { running.store(false, Ordering::Release); }
                });
                timeout.thread().unpark();
                result
            });
            unsafe { CoUninitialize() };
            eprintln!("Received {frames} frames in {:?}", start.elapsed());
            assert!(frames >= 8, "timed out waiting for process loopback samples");
            result
        }).join().unwrap();
        result.unwrap();
    }
}
