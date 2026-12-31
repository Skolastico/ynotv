import type { VodPlayInfo } from '../types/media';
import type { StoredChannel } from '../db';

export const layouts = ['main', 'pip', 'sbs', 'bigbottom', '2x2', '3x3', '4x4'] as const;
export type LayoutMode = typeof layouts[number];
export type MultiviewEngineMode = 'mpv_canvas' | 'hls';
export interface MainSlot {
  channelName: string | null;
  channelUrl: string | null;
  sourceName: string | null;
  streamId?: string;
  sourceId?: string;
  userAgent?: string;
  // Only for active playback. A layout backup consists exclusively of live IDs.
  vod?: VodPlayInfo;
}
export interface ViewerSlot extends MainSlot { id: number; active: boolean; revision?: number }
export interface SavedLayoutState {
  layout: LayoutMode;
  engineMode?: MultiviewEngineMode;
  mainChannel: MainSlot;
  slots: ViewerSlot[];
}
export function isSavedLayout(value: SavedLayoutState | null | undefined): value is SavedLayoutState {
  // Older exports may have unrelated view settings in this field. Do not let
  // a stale entry break the startup screen or dispatch an invalid lookup.
  const text = (v: unknown) => v == null || typeof v === 'string';
  const channel = (row: MainSlot) => !!row && typeof row === 'object'
    && text(row.channelName) && text(row.channelUrl) && text(row.sourceName)
    && text(row.streamId) && text(row.sourceId);
  return !!value && layouts.includes(value.layout) && channel(value.mainChannel)
    && Array.isArray(value.slots) && value.slots.length <= 15
    && value.slots.every(row => channel(row) && fitsSlot('4x4', row.id) && typeof row.active === 'boolean');
}

export type SendToSlot = (slot: number, channel: StoredChannel) => void;

export const presetStorageKey = 'ynotv:multiviewPresets';
export const emptyMain: MainSlot = { channelName: null, channelUrl: null, sourceName: null };
export const emptySlot = (id: number): ViewerSlot => ({ ...emptyMain, id, active: false });
export const gridSide = (mode?: string) => mode === '4x4' ? 4 : mode === '3x3' ? 3 : mode === '2x2' ? 2 : 0;
export const slotCount = (mode?: string) => gridSide(mode) ** 2 ||
  (mode === 'bigbottom' ? 4 : mode === 'sbs' || mode === 'pip' ? 2 : 1);
export const secondaryIds = (mode?: string) => Array.from({ length: slotCount(mode) - 1 }, (_, i) => i + 2);
export const fitsSlot = (mode: string, id: number) => Number.isInteger(id) && id > 1 && id <= slotCount(mode);
export const allSlotIds = secondaryIds('4x4');

export interface LayoutPreset {
  name: string;
  layout: LayoutMode;
  engineMode: MultiviewEngineMode;
  channels: { id: number; streamId: string; sourceId: string }[];
}

export function identifiedChannel(channel: MainSlot) {
  return !channel.vod && !!(channel.sourceId && channel.streamId && channel.streamId !== 'vod'
    && !channel.streamId.startsWith('recording_') && !channel.streamId.startsWith('swap_'));
}

// Named layouts are portable references to local channels. Never export playback URLs,
// request headers or provider tokens. A restore resolves fresh links through the source.
export function makePreset(name: string, state: SavedLayoutState): LayoutPreset | null {
  const clean = name.trim().slice(0, 60);
  if (!clean || !layouts.includes(state.layout)) return null;
  const channels: LayoutPreset['channels'] = [];
  const add = (id: number, ch: MainSlot) => {
    if (identifiedChannel(ch)) channels.push({ id, streamId: ch.streamId!, sourceId: ch.sourceId! });
  };
  add(1, state.mainChannel);
  for (const slot of state.slots) {
    if (slot.active && fitsSlot(state.layout, slot.id)) add(slot.id, slot);
  }
  return channels.length ? { name: clean, layout: state.layout, engineMode: state.engineMode ?? 'hls', channels } : null;
}

export function parsePresets(raw: string | null): LayoutPreset[] {
  try {
    const list: unknown = JSON.parse(raw || '[]');
    if (!Array.isArray(list)) return [];
    const result: LayoutPreset[] = [];
    for (const p of list) {
      if (!p || typeof p.name !== 'string' || !layouts.includes(p.layout) || !Array.isArray(p.channels)) continue;
      const used = new Set<number>();
      const state: SavedLayoutState = {
        layout: p.layout, engineMode: p.engineMode === 'mpv_canvas' ? 'mpv_canvas' : 'hls',
        mainChannel: emptyMain, slots: [],
      };
      for (const entry of p.channels) {
        if (!entry || used.has(entry.id) || typeof entry.sourceId !== 'string' || typeof entry.streamId !== 'string') continue;
        used.add(entry.id);
        const ch = { ...emptyMain, streamId: entry.streamId, sourceId: entry.sourceId };
        if (entry.id === 1) state.mainChannel = ch;
        else if (fitsSlot(p.layout, entry.id)) state.slots.push({ ...ch, id: entry.id, active: true });
      }
      const preset = makePreset(p.name, state);
      if (preset && !result.some(s => s.name === preset.name)) result.push(preset);
    }
    return result;
  } catch { return []; }
}

export function rememberChannel(ch: MainSlot): MainSlot {
  if (ch.vod) return emptyMain;
  // Old saves had only a URL. Keep them readable until an ID has been found.
  return {
    channelName: ch.channelName, sourceName: ch.sourceName, channelUrl: identifiedChannel(ch) ? null : ch.channelUrl,
    sourceId: ch.sourceId, streamId: ch.streamId,
  };
}

export function mergeLayout(current: SavedLayoutState, previous?: SavedLayoutState | null): SavedLayoutState {
  const slots = new Map((previous?.slots || []).map(s => [s.id, s]));
  for (const slot of current.slots) {
    if (fitsSlot(current.layout, slot.id)) slots.set(slot.id, slot);
  }
  return {
    layout: current.layout, engineMode: current.engineMode, mainChannel: rememberChannel(current.mainChannel),
    slots: allSlotIds.flatMap(id => {
      const slot = slots.get(id);
      return slot?.active && !slot.vod ? [{ ...rememberChannel(slot), id, active: true }] : [];
    }),
  };
}
