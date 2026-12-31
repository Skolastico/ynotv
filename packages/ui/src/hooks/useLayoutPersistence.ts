import type { VodPlayInfo } from '../types/media';
import { useState, useCallback, useRef, useEffect } from 'react';
import { useMultiview } from './useMultiview';
import { db, type StoredChannel } from '../db';
import { resolvePlayUrl } from '../services/stream-resolver';
import { useToastStore } from '../stores/toastStore';
import i18n from '../i18n';
import {
  emptyMain, fitsSlot, identifiedChannel, isSavedLayout, layouts, makePreset, mergeLayout, parsePresets, presetStorageKey,
  type LayoutMode, type LayoutPreset, type MainSlot, type MultiviewEngineMode, type SavedLayoutState,
} from '../utils/multiview';

export type { LayoutMode, MultiviewEngineMode, SavedLayoutState } from '../utils/multiview';

interface UseLayoutPersistenceOptions {
  enabled: boolean;
  reopenLastOnStartup?: boolean;
  initialSavedState?: SavedLayoutState | null;
  settingsLoaded?: boolean;
  mpvReady?: boolean;
  onLoadMainVod: (info: VodPlayInfo) => Promise<unknown>;
  onLoadMainChannel: (channel: StoredChannel) => void | Promise<void>;
}

async function findChannel(saved: MainSlot): Promise<StoredChannel | undefined> {
  if (saved.streamId) {
    const channel = await db.channels.get(saved.streamId);
    return channel && channel.source_id === saved.sourceId ? channel : undefined;
  }
  // Old last-session records were stored by URL. Only use them if still present locally.
  if (!saved.channelUrl) return;
  return db.channels.where('direct_url').equals(saved.channelUrl).first();
}

function unavailable() {
  useToastStore.getState().addToast(i18n.t('player:failedToLoadStream'), 'error');
}

export function useLayoutPersistence(options: UseLayoutPersistenceOptions) {
  const { enabled, reopenLastOnStartup, settingsLoaded, mpvReady, initialSavedState } = options;
  const multiview = useMultiview();
  const { layoutRef, slotsRef, engineModeRef, switchLayout: changeLayout, setEngineMode: changeEngine,
    assignSlot, reloadSlot: restartSlot } = multiview;
  const [isRestoring, setIsRestoring] = useState(false);
  const [presets, setPresets] = useState(() => parsePresets(localStorage.getItem(presetStorageKey)));
  const main = useRef<MainSlot>(emptyMain);
  const state = useRef<SavedLayoutState | null>(null);
  const ready = useRef(false);
  const optionsRef = useRef(options);
  optionsRef.current = options;
  const generation = useRef(0);
  const restoring = useRef(false);
  const pending = useRef(new Map<number, symbol>());
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const dirty = useRef(false);

  const snapshot = useCallback((): SavedLayoutState => ({
    layout: layoutRef.current, engineMode: engineModeRef.current,
    mainChannel: main.current, slots: slotsRef.current,
  }), [layoutRef, engineModeRef, slotsRef]);

  const flush = useCallback(() => {
    clearTimeout(timer.current);
    const savedLayoutState = state.current;
    if (!dirty.current || !savedLayoutState || !optionsRef.current.enabled) return;
    dirty.current = false;
    try {
      const current = JSON.parse(localStorage.getItem('app-settings') || '{}');
      localStorage.setItem('app-settings', JSON.stringify({ ...current, savedLayoutState }));
    } catch { /* Native storage is also updated below. */ }
    if (window.storage) {
      void window.storage.updateSettings({ savedLayoutState }).catch(() => {
        console.warn('[Multiview] Could not save the last layout.');
      });
    }
  }, []);

  const save = useCallback(() => {
    // Opening a large preset resolves each link separately. Never replace a
    // complete backup with the first few cells while those requests are pending.
    if (!optionsRef.current.enabled || !ready.current || restoring.current) return;
    state.current = mergeLayout(snapshot(), state.current);
    dirty.current = true;
    clearTimeout(timer.current);
    timer.current = setTimeout(flush, 150);
  }, [flush, snapshot]);

  useEffect(() => {
    window.addEventListener('beforeunload', flush);
    return () => {
      window.removeEventListener('beforeunload', flush);
      flush();
    };
  }, [flush]);

  const notifyMainLoaded = useCallback((channelName: string, channelUrl: string, sourceName?: string | null,
    channel?: StoredChannel, userAgent?: string) => {
    main.current = {
      channelName, channelUrl, sourceName: sourceName ?? null, userAgent,
      streamId: channel?.stream_id, sourceId: channel?.source_id,
    };
    save();
  }, [save]);

  const notifyMainVod = useCallback((vod: VodPlayInfo, url: string, userAgent?: string) => {
    main.current = {
      channelName: [vod.title, vod.episodeInfo].filter(Boolean).join(' · '),
      channelUrl: url, sourceName: null, userAgent, vod,
    };
    save();
  }, [save]);

  const sendVodToSlot = useCallback(async (id: number, vod: VodPlayInfo) => {
    if (!fitsSlot(layoutRef.current, id)) return false;
    const token = Symbol();
    pending.current.set(id, token);
    try {
      const resolved = await resolvePlayUrl(vod.source_id, vod.url);
      if (pending.current.get(id) !== token) return false;
      if (!resolved.url) throw new Error('Missing link');
      assignSlot(id, {
        channelName: [vod.title, vod.episodeInfo].filter(Boolean).join(' · '),
        channelUrl: resolved.url, sourceName: resolved.sourceName ?? null, userAgent: resolved.userAgent, vod,
      });
      save();
      return true;
    } catch {
      if (pending.current.get(id) === token) unavailable();
      return false;
    } finally {
      if (pending.current.get(id) === token) pending.current.delete(id);
    }
  }, [assignSlot, layoutRef, save]);

  const clearMain = useCallback(() => {
    main.current = emptyMain;
    save();
  }, [save]);

  const loadSecondary = useCallback(async (id: number, entry: StoredChannel | MainSlot, quiet = false) => {
    if (!fitsSlot(layoutRef.current, id)) return false;
    const token = Symbol();
    pending.current.set(id, token);
    const current = () => pending.current.get(id) === token && fitsSlot(layoutRef.current, id);
    try {
      const channel = 'stream_id' in entry ? entry : await findChannel(entry);
      if (!current()) return true;
      if (!channel?.direct_url) throw new Error('Missing channel');
      const resolved = await resolvePlayUrl(channel.source_id, channel.direct_url);
      if (!current()) return true;
      if (!resolved.url) throw new Error('Missing link');
      assignSlot(id, {
        channelName: channel.alias || channel.name, channelUrl: resolved.url,
        sourceName: resolved.sourceName ?? null, userAgent: resolved.userAgent,
        streamId: channel.stream_id, sourceId: channel.source_id,
      });
      save();
      return true;
    } catch {
      if (current() && !quiet) unavailable();
      return false;
    } finally {
      if (current()) pending.current.delete(id);
    }
  }, [assignSlot, layoutRef, save]);

  const sendToSlot = useCallback((id: number, channel: StoredChannel) => {
    void loadSecondary(id, channel);
  }, [loadSecondary]);

  const missingSlots = useCallback(async (id: number, saved: SavedLayoutState) => {
    // Limit simultaneous logins/link generation for large grids.
    const queue = saved.slots.filter(slot => slot.active && fitsSlot(layoutRef.current, slot.id)
      && !slotsRef.current.some(s => s.id === slot.id && s.active));
    let failures = 0;
    async function worker() {
      while (generation.current === id && queue.length) {
        const slot = queue.shift()!;
        if (pending.current.has(slot.id) || slotsRef.current.some(s => s.id === slot.id && s.active)) continue;
        if (!await loadSecondary(slot.id, slot, true)) failures++;
      }
    }
    await Promise.all([worker(), worker()]);
    if (failures && generation.current === id) unavailable();
  }, [layoutRef, loadSecondary, slotsRef]);

  const switchLayout = useCallback(async (mode: LayoutMode) => {
    if (!layouts.includes(mode)) return;
    const id = ++generation.current;
    pending.current.clear();
    restoring.current = false;
    setIsRestoring(false);
    const previous = state.current;
    changeLayout(mode);
    if (optionsRef.current.enabled && previous && mode !== 'main') await missingSlots(id, previous);
    if (generation.current === id) save();
  }, [changeLayout, missingSlots, save]);

  const setEngineMode = useCallback((mode: MultiviewEngineMode) => {
    changeEngine(mode);
    save();
  }, [changeEngine, save]);

  const stopSlot = useCallback((id: number) => {
    pending.current.delete(id);
    assignSlot(id, null);
    save();
  }, [assignSlot, save]);

  const reloadSlot = useCallback((id: number) => {
    const slot = slotsRef.current.find(s => s.id === id);
    if (slot?.active && slot.vod) void sendVodToSlot(id, slot.vod);
    else if (slot?.active && identifiedChannel(slot)) void loadSecondary(id, slot);
    else restartSlot(id);
  }, [loadSecondary, restartSlot, sendVodToSlot, slotsRef]);

  const swapWithMain = useCallback(async (id: number) => {
    const next = slotsRef.current.find(s => s.id === id);
    if (!next?.active) return;
    const version = generation.current;
    const before = main.current;
    try {
      const channel = next.vod ? undefined : await findChannel(next);
      if (generation.current !== version || slotsRef.current.find(s => s.id === id) !== next) return;
      if (!next.vod && !channel) throw new Error('Missing channel');
      // The regular playback path handles MPV, history and stream headers. Loading it
      // here too would open an extra provider connection for every swap.
      pending.current.delete(id);
      assignSlot(id, before.channelUrl ? before : null);
      if (next.vod) await optionsRef.current.onLoadMainVod(next.vod);
      else if (channel) await optionsRef.current.onLoadMainChannel(channel);
      if (version === generation.current) save();
    } catch { unavailable(); }
  }, [assignSlot, save, slotsRef]);

  const restore = useCallback(async (saved: SavedLayoutState, named: boolean) => {
    if (!isSavedLayout(saved)) return;
    const id = ++generation.current;
    pending.current.clear();
    restoring.current = true;
    setIsRestoring(true);
    try {
      const first = saved.mainChannel;
      const hasFirst = first && (first.streamId || first.channelUrl);
      const channel = hasFirst ? await findChannel(first) : undefined;
      if (id !== generation.current) return;
      if (hasFirst && !channel) {
        unavailable();
        if (named && !saved.slots.length) return;
      }
      changeEngine(saved.engineMode === 'mpv_canvas' ? 'mpv_canvas' : 'hls');
      changeLayout(saved.layout, true);
      if (named) {
        clearTimeout(timer.current);
        dirty.current = false;
        state.current = null;
      }
      if (channel) await optionsRef.current.onLoadMainChannel(channel);
      if (id === generation.current) await missingSlots(id, saved);
      if (id === generation.current) {
        restoring.current = false;
        save();
      }
    } catch { unavailable(); }
    finally {
      if (id === generation.current) {
        restoring.current = false;
        setIsRestoring(false);
      }
    }
  }, [changeEngine, changeLayout, missingSlots, save]);

  useEffect(() => {
    if (!settingsLoaded || !mpvReady || ready.current) return;
    ready.current = true;
    if (!enabled || !isSavedLayout(initialSavedState)) return;
    state.current = initialSavedState;
    if (reopenLastOnStartup) void restore(initialSavedState, false);
  }, [enabled, initialSavedState, mpvReady, reopenLastOnStartup, restore, settingsLoaded]);

  const restorePreset = useCallback(async (preset: LayoutPreset) => {
    const saved: SavedLayoutState = {
      layout: preset.layout, engineMode: preset.engineMode, mainChannel: emptyMain, slots: [],
    };
    for (const { id, sourceId, streamId } of preset.channels) {
      const channel = { ...emptyMain, streamId, sourceId };
      if (id === 1) saved.mainChannel = channel;
      else saved.slots.push({ ...channel, id, active: true });
    }
    await restore(saved, true);
  }, [restore]);

  const savePreset = useCallback((name: string) => {
    const preset = makePreset(name, snapshot());
    if (!preset || presets.some(p => p.name === preset.name)) return false;
    const next = [...presets, preset];
    localStorage.setItem(presetStorageKey, JSON.stringify(next));
    setPresets(next);
    return true;
  }, [presets, snapshot]);

  const removePreset = useCallback((name: string) => {
    const next = presets.filter(p => p.name !== name);
    localStorage.setItem(presetStorageKey, JSON.stringify(next));
    setPresets(next);
  }, [presets]);

  return {
    ...multiview, switchLayout, setEngineMode, sendToSlot, stopSlot, reloadSlot, swapWithMain,
    notifyMainLoaded, notifyMainVod, sendVodToSlot, clearMain, isRestoring, presets, savePreset, restorePreset, removePreset,
  };
}
