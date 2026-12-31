import { invoke } from '@tauri-apps/api/core';
import type { SubtitleSettings } from '../components/settings/SubtitlesTab';

export function resolveSubAssOverride(override?: string): 'no' | 'scale' | 'force' | 'strip' {
  if (override === 'no' || override === 'scale' || override === 'force') return override;
  return 'strip';
}

export function subtitleBackground(color: string, opacity: number) {
  const hex = color.replace('#', '').substring(0, 6);
  const rgb = [0, 2, 4].map(i => parseInt(hex.slice(i, i + 2), 16) / 255);
  return [...rgb, opacity / 100].join('/');
}

export function subtitleSize(size: number, override?: string) {
  const mode = resolveSubAssOverride(override);
  return {
    'sub-font-size': size,
    'sub-scale': mode === 'scale' ? Math.max(0.2, Math.min(3, size / 35)) : 1,
    'sub-ass-override': mode,
    'sub-ass-scale-with-window': true,
  };
}

// Property names are intentionally unique. Reapplying the ASS override for
// each alignment/size/position setting used to cost several round trips.
export function subtitleProperties(s: Partial<SubtitleSettings>, target: 'load' | 'track') {
  const values: Record<string, string | boolean | number> = {
    ...(target === 'track' ? { 'sub-visibility': true } : {}),
    ...subtitleSize(s.defaultSize || 35, s.subAssOverride),
    'sub-align-x': s.subAlign === 'left' || s.subAlign === 'right' ? s.subAlign : 'center',
  };
  if (s.subColor) values['sub-color'] = s.subColor;
  if (s.subBackgroundEnabled && s.subBackgroundColor) {
    values['sub-back-color'] = subtitleBackground(s.subBackgroundColor, s.subBackgroundOpacity ?? 80);
    values['sub-border-style'] = 'background-box';
  } else if (s.subBackgroundEnabled === false) {
    values['sub-back-color'] = subtitleBackground(s.subBackgroundColor || '#000000', 0);
    values['sub-border-style'] = 'outline-and-shadow';
  }
  if (s.subOutlineColor) values['sub-border-color'] = s.subOutlineColor;
  if (s.subVerticalOffset !== undefined) values['sub-pos'] = Math.max(0, Math.min(100, s.subVerticalOffset));
  if (target === 'load') {
    if (s.subDelay) values['sub-delay'] = s.subDelay;
    if (s.audioDevice) values['audio-device'] = s.audioDevice;
  }
  return values;
}

export async function applyPlayerPreferences(values: ReturnType<typeof subtitleProperties>) {
  const properties = Object.entries(values);
  if (typeof navigator !== 'undefined' && navigator.platform?.startsWith('Win')) {
    await invoke('mpv_set_properties', { properties, bestEffort: true });
    return;
  }
  for (const [name, value] of properties) {
    await invoke('mpv_set_property', { name, value }).catch(() => {});
  }
}
