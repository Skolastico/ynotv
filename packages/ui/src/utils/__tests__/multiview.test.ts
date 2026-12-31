import { describe, expect, it } from 'vitest';
import { allSlotIds, emptyMain, fitsSlot, isSavedLayout, makePreset, mergeLayout, parsePresets, secondaryIds, slotCount, type SavedLayoutState } from '../multiview';
import { primaryRect } from '../../hooks/useMultiview';

const channel = {
  sourceId: 's1', streamId: 's1_99', channelName: 'Live channel', sourceName: 'Account',
  channelUrl: 'https://private.test/link?token=abc', userAgent: 'special-agent',
};
const base: SavedLayoutState = {
  layout: '4x4', mainChannel: channel, engineMode: 'mpv_canvas',
  slots: [2, 4, 9, 16].map(id => ({ ...channel, id, streamId: 's1_' + id, active: true })),
};

describe('multiview layouts', () => {
  it('accepts legacy url-only sessions and rejects incomplete imported view settings', () => {
    expect(isSavedLayout(base)).toBe(true);
    expect(isSavedLayout({
      layout: 'sbs', mainChannel: { ...emptyMain, channelUrl: 'http://tv.test/live' },
      slots: [{ ...emptyMain, id: 2, active: false }],
    })).toBe(true);
    for (const bad of [null, {}, { activeView: 'livetv' }, { ...base, mainChannel: null },
      { ...base, slots: [null] }, { ...base, slots: [{ ...base.slots[0], id: 18 }] },
      { ...base, mainChannel: { ...channel, streamId: 7 } }]) {
      expect(isSavedLayout(bad as SavedLayoutState)).toBe(false);
    }
  });

  it('only enables visible cells, up to 16 including the native main view', () => {
    expect(['main', 'sbs', 'pip', 'bigbottom', '2x2', '3x3', '4x4'].map(slotCount)).toEqual([1, 2, 2, 4, 4, 9, 16]);
    expect(secondaryIds('3x3')).toEqual([2, 3, 4, 5, 6, 7, 8, 9]);
    expect(allSlotIds).toHaveLength(15);
    expect(fitsSlot('4x4', 17)).toBe(false);
    expect(fitsSlot('4x4', 1)).toBe(false);
    expect(fitsSlot('sbs', 3)).toBe(false);
    expect(fitsSlot('pip', 2.5)).toBe(false);
  });

  it('matches the CSS gap and device scale', () => {
    const prev = Object.getOwnPropertyDescriptor(globalThis, 'window');
    Object.defineProperty(globalThis, 'window', { value: { innerWidth: 1600, innerHeight: 900, devicePixelRatio: 1.25 }, configurable: true });
    try {
      expect(primaryRect('4x4')).toEqual({ x: 0, y: 0, w: 497, h: 279 });
      expect(primaryRect('3x3')).toEqual({ x: 0, y: 0, w: 664, h: 373 });
    } finally {
      if (prev) Object.defineProperty(globalThis, 'window', prev);
      else Reflect.deleteProperty(globalThis, 'window');
    }
  });

  it('exports only references for visible channels and does not keep signed URLs in new sessions', () => {
    const preset = makePreset('  Sports ', { ...base, layout: '3x3' })!;
    expect(preset.name).toBe('Sports');
    expect(preset.channels.map(ch => ch.id)).toEqual([1, 2, 4, 9]);
    expect(JSON.stringify(preset)).not.toMatch(/private|token|agent|Live channel|Account/i);
    const roundTrip = parsePresets(JSON.stringify([preset]));
    expect(roundTrip).toEqual([preset]);
    expect(JSON.stringify(mergeLayout(base))).not.toMatch(/private|token|agent/i);
  });

  it('remembers hidden slots across layout changes but forgets stopped slots', () => {
    const split = mergeLayout({ ...base, layout: 'sbs', slots: [{ ...base.slots[0], active: false }] }, base);
    expect(split.slots.map(s => s.id)).toEqual([4, 9, 16]);
    expect(split.layout).toBe('sbs');
    const single = mergeLayout({ ...base, layout: 'main', slots: [] }, split);
    expect(single.slots.map(s => s.id)).toEqual([4, 9, 16]);
    expect(mergeLayout(base, single).slots).toHaveLength(4);
  });

  it('keeps movies, episodes and their active playback URLs out of channel presets and backups', () => {
    const video = { ...channel, vod: { type: 'movie' as const, url: 'https://movie.test/token', title: 'Movie' } };
    const state = { ...base, mainChannel: video, slots: [{ id: 2, active: true, ...video }, base.slots[2]] };
    expect(makePreset('Live only', state)?.channels.map(s => s.id)).toEqual([9]);
    expect(JSON.stringify(mergeLayout(state))).not.toMatch(/movie|token|agent/i);
  });

  it('rejects broken, duplicate and out-of-bounds slots in imported presets', () => {
    const good = makePreset('News', base)!;
    expect(parsePresets('{')).toEqual([]);
    expect(parsePresets('[null, {}, 5]')).toEqual([]);
    expect(makePreset('Empty', { ...base, mainChannel: emptyMain, slots: [] })).toBeNull();
    const bad = { ...good, channels: [...good.channels, ...good.channels, { ...good.channels[0], id: 33 }] };
    expect(parsePresets(JSON.stringify([bad, good, { ...good, layout: '???' }]))).toEqual([good]);
  });
});
