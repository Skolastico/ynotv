import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { subscribeToSpectrum } from '../radioSpectrum';

vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn() }));
vi.mock('@tauri-apps/api/event', () => ({ listen: vi.fn() }));

const stop = vi.fn();
const flush = () => new Promise(resolve => setTimeout(resolve, 0));

beforeEach(() => {
  vi.stubGlobal('navigator', { platform: 'Win32' });
  vi.mocked(listen).mockResolvedValue(stop);
  vi.mocked(invoke).mockResolvedValue(undefined);
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.resetAllMocks();
});

describe('Windows radio spectrum', () => {
  it('shares one capture across the guide and the player, then releases it exactly once', async () => {
    const preview = vi.fn(), full = vi.fn();
    const leavePreview = subscribeToSpectrum(preview);
    const leaveFull = subscribeToSpectrum(full);
    await flush();
    expect(listen).toHaveBeenCalledTimes(1);
    expect(invoke).toHaveBeenCalledWith('set_visualizer_active', { active: true });
    leavePreview();
    leavePreview();
    const payload = { bins: [0.4], wave: [0.5] };
    vi.mocked(listen).mock.calls[0][1]({ event: 'audio-spectrum-data', id: 1, payload });
    expect(full).toHaveBeenCalledWith(payload);
    expect(preview).not.toHaveBeenCalled();
    expect(stop).not.toHaveBeenCalled();
    leaveFull();
    await flush();
    expect(stop).toHaveBeenCalledTimes(1);
    expect(invoke).toHaveBeenCalledTimes(2);
    expect(invoke).toHaveBeenLastCalledWith('set_visualizer_active', { active: false });
  });

  it('does not open a worker when a pending listener outlives the radio channel', async () => {
    let finish!: (fn: () => void) => void;
    vi.mocked(listen).mockReturnValueOnce(new Promise(resolve => { finish = resolve; }));
    const end = subscribeToSpectrum(vi.fn());
    await flush();
    end();
    finish(stop);
    await flush();
    expect(stop).toHaveBeenCalledTimes(1);
    expect(invoke).not.toHaveBeenCalled();
  });

  it('closes a pending activation before processing a final unmount', async () => {
    let activate!: () => void;
    vi.mocked(invoke).mockReturnValueOnce(new Promise<void>(resolve => { activate = resolve; }));
    const end = subscribeToSpectrum(vi.fn());
    await flush();
    end();
    activate();
    await flush();
    expect(stop).toHaveBeenCalledTimes(1);
    expect(invoke).toHaveBeenLastCalledWith('set_visualizer_active', { active: false });
  });

  it('does not open a capture on other platforms or during a same-tick mount and unmount', async () => {
    subscribeToSpectrum(vi.fn())();
    vi.stubGlobal('navigator', { platform: 'MacIntel' });
    const close = subscribeToSpectrum(vi.fn());
    await flush();
    close();
    expect(listen).not.toHaveBeenCalled();
    expect(invoke).not.toHaveBeenCalled();
  });
});
