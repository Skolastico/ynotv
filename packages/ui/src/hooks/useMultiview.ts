import { useState, useCallback, useRef } from 'react';
import { invoke } from '@tauri-apps/api/core';
import {
    allSlotIds, emptySlot, fitsSlot, gridSide,
    type LayoutMode, type MainSlot, type MultiviewEngineMode, type ViewerSlot,
} from '../utils/multiview';

export type { LayoutMode, MainSlot, MultiviewEngineMode, ViewerSlot } from '../utils/multiview';

function dpr() {
    return window.devicePixelRatio || 1;
}

/** Compute the target rect (in physical pixels) for the primary MPV slot on the Hero page */
export function primaryRect(mode: LayoutMode, _engineMode?: MultiviewEngineMode): { x: number; y: number; w: number; h: number } {
    const d = dpr();
    const W = Math.round(window.innerWidth * d);
    const H = Math.round(window.innerHeight * d);
    const gap = Math.round(2 * d);

    switch (mode) {
        case '2x2':
        case '3x3':
        case '4x4': {
            const n = gridSide(mode);
            return { x: 0, y: 0, w: Math.floor((W - (n - 1) * gap) / n), h: Math.floor((H - (n - 1) * gap) / n) };
        }
        case 'bigbottom': {
            const cellW = Math.floor((W - 2 * gap) / 3);
            const cellH = Math.floor(cellW * 9 / 16);
            return { x: 0, y: 0, w: W, h: H - cellH };
        }
        case 'sbs': {
            const maxW = Math.floor((W - gap) / 2);
            const maxH = H;
            let cellW = maxW;
            let cellH = Math.floor(cellW * 9 / 16);
            if (cellH > maxH) {
                cellH = maxH;
                cellW = Math.floor(cellH * 16 / 9);
            }
            const totalW = cellW * 2 + gap;
            const offsetX = Math.floor((W - totalW) / 2);
            const offsetY = Math.floor((H - cellH) / 2);
            return { x: offsetX, y: offsetY, w: cellW, h: cellH };
        }
        default:
            // main / pip — fill window
            return { x: 0, y: 0, w: 0, h: 0 };
    }
}


export function useMultiview() {
    const [layout, setLayout] = useState<LayoutMode>('main');
    const [slots, setSlots] = useState(() => allSlotIds.map(emptySlot));
    const [engineMode, setMode] = useState<MultiviewEngineMode>(() =>
        localStorage.getItem('multiviewEngineMode') === 'mpv_canvas' ? 'mpv_canvas' : 'hls');
    const layoutRef = useRef(layout);
    const engineModeRef = useRef(engineMode);
    const slotsRef = useRef(slots);
    const latestGeometry = useRef(0);

    const syncMpvGeometry = useCallback(async (mode?: LayoutMode) => {
        const generation = ++latestGeometry.current;
        const m = mode ?? layoutRef.current;
        const placeholder = m !== 'main' ? document.querySelector('.layout-mpv-placeholder') : null;
        const rect = placeholder?.getBoundingClientRect();
        // The Guide and Sports panes own their own preview geometry.
        if (rect && (!rect.width || !rect.height)) return;
        const d = dpr();
        const r = rect ? {
            x: Math.round(rect.left * d), y: Math.round(rect.top * d),
            w: Math.round(rect.width * d), h: Math.round(rect.height * d),
        } : primaryRect(m);
        try {
            const { Bridge } = await import('../services/tauri-bridge');
            if (generation !== latestGeometry.current) return;
            await Bridge.setProperties({
                'video-zoom': 0, 'video-align-x': 0, 'video-align-y': 0,
                keepaspect: !gridSide(m) || placeholder?.classList.contains('layout-focused-main') === true,
            }).catch(() => {});
            if (generation === latestGeometry.current) {
                await invoke('mpv_set_geometry', { x: r.x, y: r.y, width: r.w, height: r.h });
            }
        } catch { /* MPV may still be starting. */ }
    }, []);

    const setEngineMode = useCallback((mode: MultiviewEngineMode) => {
        engineModeRef.current = mode;
        setMode(mode);
        localStorage.setItem('multiviewEngineMode', mode);
    }, []);

    const replaceSlots = useCallback((next: ViewerSlot[]) => {
        slotsRef.current = next;
        setSlots(next);
    }, []);

    const switchLayout = useCallback((next: LayoutMode, clear = false) => {
        layoutRef.current = next;
        replaceSlots(slotsRef.current.map(s => !clear && fitsSlot(next, s.id) ? s : emptySlot(s.id)));
        setLayout(next);
        if (next === 'main' || next === 'pip') void syncMpvGeometry('main');
    }, [replaceSlots, syncMpvGeometry]);

    const assignSlot = useCallback((id: number, channel: MainSlot | null) => {
        if (!fitsSlot(layoutRef.current, id)) return;
        replaceSlots(slotsRef.current.map(s => {
            if (s.id !== id) return s;
            if (!channel?.channelUrl) return emptySlot(id);
            return { ...channel, id, active: true, revision: (s.revision ?? 0) + 1 };
        }));
    }, [replaceSlots]);

    const reloadSlot = useCallback((id: number) => {
        const slot = slotsRef.current.find(s => s.id === id);
        if (slot?.active) assignSlot(id, slot);
    }, [assignSlot]);

    const setSlotProperty = useCallback(async (slotId: number, property: string, value: unknown) => {
        await invoke('multiview_canvas_set_property', { slotId, property, value }).catch(() => {});
    }, []);

    return {
        layout, layoutRef, slots, slotsRef, engineMode, engineModeRef,
        visibleSlots: slots.filter(s => fitsSlot(layout, s.id)),
        setEngineMode, switchLayout, assignSlot, reloadSlot, setSlotProperty, syncMpvGeometry,
    };
}
