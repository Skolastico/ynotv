import { invoke } from '@tauri-apps/api/core';
import { listen, type UnlistenFn } from '@tauri-apps/api/event';

export type SpectrumFrame = { bins: number[]; wave: number[] };

type Receiver = (data: SpectrumFrame) => void;
const viewers = new Set<Receiver>();
let unlisten: UnlistenFn | undefined;
let pending = Promise.resolve();

// The guide preview and full player can overlap during a transition. Serialize
// their requests, including a hide/unmount while listen() is still pending.
function syncCapture() {
  pending = pending.then(async () => {
    if (viewers.size && !unlisten) {
      const stop = await listen<SpectrumFrame>('audio-spectrum-data', ({ payload }) => {
        for (const receive of viewers) receive(payload);
      });
      if (!viewers.size) {
        stop();
        return;
      }
      try {
        await invoke('set_visualizer_active', { active: true });
        unlisten = stop;
      } catch (error) {
        stop();
        throw error;
      }
    } else if (!viewers.size && unlisten) {
      const stop = unlisten;
      unlisten = undefined;
      stop();
      await invoke('set_visualizer_active', { active: false });
    }
  }).catch(error => console.warn('[Radio] Audio spectrum unavailable', error));
}

export function subscribeToSpectrum(receive: Receiver): () => void {
  if (!navigator.platform.startsWith('Win')) return () => {};
  viewers.add(receive);
  if (viewers.size === 1) syncCapture();
  return () => {
    if (viewers.delete(receive) && viewers.size === 0) syncCapture();
  };
}
