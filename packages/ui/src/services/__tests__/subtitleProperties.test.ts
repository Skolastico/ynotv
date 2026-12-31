import { afterEach, describe, expect, it, vi } from 'vitest';
import { invoke } from '@tauri-apps/api/core';
import { applyPlayerPreferences, subtitleProperties, subtitleSize } from '../subtitleProperties';

vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn().mockResolvedValue(null) }));

afterEach(() => {
  vi.clearAllMocks();
  vi.unstubAllGlobals();
});

describe('player preferences', () => {
  it('sends one Windows request per load with the saved subtitle and audio preferences', async () => {
    vi.stubGlobal('navigator', { platform: 'Win32' });
    const settings = subtitleProperties({
      defaultSize: 70, subAssOverride: 'scale', subAlign: 'right', subVerticalOffset: 125,
      subBackgroundEnabled: true, subBackgroundColor: '#ff00ff', subBackgroundOpacity: 40,
      subColor: '#FFFFFF', subOutlineColor: '#222222', subDelay: -1.5, audioDevice: 'auto',
    }, 'load');
    await applyPlayerPreferences(settings);
    expect(invoke).toHaveBeenCalledTimes(1);
    expect(invoke).toHaveBeenCalledWith('mpv_set_properties', {
      properties: Object.entries(settings), bestEffort: true,
    });
    expect(settings).toEqual({
      'sub-font-size': 70, 'sub-scale': 2, 'sub-ass-override': 'scale', 'sub-ass-scale-with-window': true,
      'sub-align-x': 'right', 'sub-pos': 100, 'sub-color': '#FFFFFF', 'sub-border-color': '#222222',
      'sub-back-color': '1/0/1/0.4', 'sub-border-style': 'background-box', 'sub-delay': -1.5,
      'audio-device': 'auto',
    });
  });

  it('restores visibility without changing sync or audio device when selecting a track', () => {
    const track = subtitleProperties({
      subBackgroundEnabled: false, subDelay: -2, audioDevice: 'auto', subVerticalOffset: 0,
    }, 'track');
    expect(track).toMatchObject({
      'sub-visibility': true, 'sub-pos': 0, 'sub-ass-override': 'strip',
      'sub-back-color': '0/0/0/0', 'sub-border-style': 'outline-and-shadow',
    });
    expect(track).not.toHaveProperty('audio-device');
    expect(track).not.toHaveProperty('sub-delay');
    expect(subtitleSize(1, 'scale')['sub-scale']).toBe(0.2);
    expect(subtitleSize(250, 'scale')['sub-scale']).toBe(3);
    expect(subtitleSize(70, 'no')['sub-scale']).toBe(1);
  });

  it('continues past an unsupported property on platforms with individual writes', async () => {
    vi.stubGlobal('navigator', { platform: 'Linux' });
    vi.mocked(invoke).mockRejectedValueOnce('unsupported');
    await applyPlayerPreferences({ 'sub-scale': 1, 'sub-pos': 80 });
    expect(invoke).toHaveBeenLastCalledWith('mpv_set_property', { name: 'sub-pos', value: 80 });
  });
});
