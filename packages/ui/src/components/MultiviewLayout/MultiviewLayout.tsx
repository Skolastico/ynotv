import { needsNativePlayback } from '../../services/multiviewHls';
import { gridSide, fitsSlot, type LayoutMode } from '../../utils/multiview';
import { useRef, useState, useLayoutEffect, useCallback, useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { useToolbarDisclosure } from '../../hooks/useToolbarDisclosure';
import { HlsMultiviewCell } from '../MultiviewCell/HlsMultiviewCell';
import { CanvasMultiviewCell } from '../MultiviewCell/CanvasMultiviewCell';
import { PlayIcon, PauseIcon, ReloadIcon, StopIcon, VolumeIcon, AspectRatioIcon } from '../MultiviewCell/MultiviewIcons';
import { type AspectRatioMode, getAspectRatioLabel } from '../../services/tauri-bridge';
import { ViewerSlot, type MultiviewEngineMode } from '../../hooks/useMultiview';
import { useDraggable } from '../../hooks/useDraggable';
import { useResizable } from '../../hooks/useResizable';
import { useSettingsStore } from '../../stores/settingsStore';
import '../MultiviewCell/multiviewCellShared.css';
import './MultiviewLayout.css';

interface ViewerLayerProps {
    slot: ViewerSlot;
    layout: LayoutMode;
    activeView: string;
    hidden?: boolean;
    engine: MultiviewEngineMode;
    focus: number | null;
    expand: () => void;
    onSwapWithMain: () => void;
    onStop: () => void;
    onReload: () => void;
}

// Keep the same media element mounted while moving between player, guide and sports.
// Observe the actual target instead of reading layout 20 times/sec for each video.
function ViewerLayer({ slot, activeView, layout, hidden, engine, focus, expand, ...actions }: ViewerLayerProps) {
    const ref = useRef<HTMLDivElement>(null);
    const [fallback, setFallback] = useState(false);
    const unsupported = useCallback(() => setFallback(true), []);
    const native = engine === 'mpv_canvas' || fallback || needsNativePlayback(slot.channelUrl ?? '');
    const focused = focus === slot.id;
    useLayoutEffect(() => {
        const node = ref.current;
        if (!node) return;
        const prefix = activeView === 'guide' ? 'epg' : activeView === 'sports' ? 'sports' : 'multiview';
        const id = prefix + '-slot-container-' + slot.id;
        let target: HTMLElement | null = null;
        let frame = 0;
        const update = () => {
            frame = 0;
            const next = document.getElementById(id);
            if (next) mounts.disconnect();
            else if (!hidden && activeView !== 'none') {
                // A lazy guide or sports view may not have mounted yet. Stop
                // scanning its subtree once this slot has its ResizeObserver.
                mounts.observe(document.body, { childList: true, subtree: true });
            }
            if (next !== target) {
                resize.disconnect();
                styles.disconnect();
                target = next;
                if (target) {
                    resize.observe(target);
                    const parent = target.closest('.layout-pip-overlay, .sports-mv-layout, .guide-top-section');
                    if (parent) styles.observe(parent, { attributes: true, attributeFilter: ['style', 'class'] });
                    styles.observe(document.documentElement, { attributes: true, attributeFilter: ['style'] });
                }
            }
            const rect = target?.getBoundingClientRect();
            if (hidden || !target || !rect?.width || !rect.height) {
                node.style.display = 'none';
                return;
            }
            const zoom = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--app-zoom')) || 1;
            Object.assign(node.style, {
                display: 'block', position: 'fixed', overflow: 'hidden',
                left: (focused ? 0 : rect.left / zoom) + 'px',
                top: (focused ? 0 : rect.top / zoom) + 'px',
                width: (focused ? window.innerWidth : rect.width) / zoom + 'px',
                height: (focused ? window.innerHeight : rect.height) / zoom + 'px',
                zIndex: activeView === 'none' ? (focused ? '54' : layout === 'pip' ? '49' : '10') : '1000',
                borderRadius: focused ? '0' : getComputedStyle(target).borderRadius,
            });
        };
        const schedule = () => { if (!frame) frame = requestAnimationFrame(update); };
        const resize = new ResizeObserver(schedule);
        const styles = new MutationObserver(schedule);
        const mounts = new MutationObserver(() => {
            if (!target?.isConnected && document.getElementById(id)) schedule();
        });
        update();
        schedule();
        const onTransition = (event: Event) => {
            if (event.target instanceof Element && target && event.target.contains(target)) schedule();
        };
        window.addEventListener('resize', schedule);
        document.addEventListener('transitionend', onTransition, true);
        return () => {
            cancelAnimationFrame(frame);
            mounts.disconnect();
            styles.disconnect();
            resize.disconnect();
            document.removeEventListener('transitionend', onTransition, true);
            window.removeEventListener('resize', schedule);
        };
    }, [slot.id, layout, activeView, hidden, focused]);

    const props = {
        slotId: slot.id, active: slot.active, channelName: slot.channelName,
        channelUrl: slot.channelUrl, sourceName: slot.sourceName, userAgent: slot.userAgent,
        hidden, ...actions,
    };
    return (
        <div ref={ref} className="hls-absolute-wrapper"
            data-engine={native ? 'mpv' : 'hls'}
            style={{ visibility: focus && !focused ? 'hidden' : 'visible' }}>
            {native ? <CanvasMultiviewCell {...props} /> :
                <HlsMultiviewCell {...props} onUnsupported={unsupported} />}
            {activeView === 'none' && layout !== 'pip' && !focus && <ExpandButton onClick={expand} />}
        </div>
    );
}

function ExpandButton({ onClick }: { onClick: () => void }) {
    const { t } = useTranslation('common');
    return (
        <button className="mv-expand" title={t('expand')} aria-label={t('expand')}
            onClick={event => { event.stopPropagation(); onClick(); }}>
            <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden>
                <path d="M2 6V2h4M10 2h4v4M14 10v4h-4M6 14H2v-4" />
            </svg>
        </button>
    );
}

interface MultiviewLayoutProps {
    layout: LayoutMode;
    slots: ViewerSlot[];
    engineMode: MultiviewEngineMode;
    mainChannelName: string | null;
    mainPlaying: boolean;
    mainMuted: boolean;
    mainVolume: number;
    mainAspectRatio?: AspectRatioMode;
    onMainSetAspectRatio?: (mode: AspectRatioMode) => void;
    onMainTogglePlayPause: () => void;
    onMainToggleMute: () => void;
    onMainSetVolume: (vol: number) => void;
    onSwapWithMain: (slotId: number) => void;
    onMainStop: () => void;
    onMainReload: () => void;
    onStop: (slotId: number) => void;
    onReload: (slotId: number) => void;
    onSetProperty: (slotId: number, property: string, value: any) => void;
    onReposition?: () => void;
    onSwitchLayout?: (layout: LayoutMode) => void;
    hidden?: boolean;
    activeView: string;
    syncMpvGeometry?: () => void;
}

export function MultiviewLayout({
    layout,
    slots,
    engineMode,
    mainChannelName,
    mainPlaying,
    mainMuted,
    mainVolume,
    mainAspectRatio,
    onMainSetAspectRatio,
    onMainTogglePlayPause,
    onMainToggleMute,
    onMainSetVolume,
    onSwapWithMain,
    onMainStop,
    onMainReload,
    onStop,
    onReload,
    onSetProperty,
    onReposition,
    onSwitchLayout,
    hidden,
    activeView,
    syncMpvGeometry,
}: MultiviewLayoutProps) {
    const { t } = useTranslation('player');
    const [focus, setFocus] = useState<number | null>(null);
    const side = gridSide(layout);
    const visible = slots.filter(s => fitsSlot(layout, s.id));
    const active = visible.filter(s => s.active);
    const focused = focus && (focus === 1 || active.some(s => s.id === focus)) && activeView === 'none' ? focus : null;
    useLayoutEffect(() => { setFocus(null); }, [layout, activeView]);
    useEffect(() => {
        if (!focused) return;
        const escape = (event: KeyboardEvent) => {
            if (event.key !== 'Escape') return;
            event.stopImmediatePropagation();
            event.preventDefault();
            setFocus(null);
        };
        window.addEventListener('keydown', escape, true);
        return () => window.removeEventListener('keydown', escape, true);
    }, [focused]);
    const [showMainAspectMenu, setShowMainAspectMenu] = useState(false);
    const aspectDisclosure = useToolbarDisclosure<HTMLDivElement>(showMainAspectMenu, setShowMainAspectMenu);
    const audioMaxVolume = useSettingsStore((s) => s.subtitleSettings?.audioMaxVolume || 100);
    const slot2 = slots.find(s => s.id === 2)!;
    const slot3 = slots.find(s => s.id === 3)!;
    const slot4 = slots.find(s => s.id === 4)!;
    const pipDragRef = useRef<HTMLDivElement>(null);
    const pipResizeRef = useRef<HTMLDivElement>(null);
    useDraggable(pipDragRef, () => {
        onReposition?.();
    });
    useResizable(pipResizeRef, pipDragRef, () => {
        onReposition?.();
    }, 16 / 9, 36);

    // Sync native MPV geometry when placeholder renders on the Hero page.
    // Event-driven only (mount, window resize, placeholder size change) plus a
    // single post-paint pass — the old continuous 100ms polling interval is gone.
    useLayoutEffect(() => {
        if (activeView !== 'none' || layout === 'main') return;

        const placeholder = document.querySelector('.layout-mpv-placeholder');
        if (!placeholder) return;

        const updatePosition = () => {
            if (activeView === 'none') {
                syncMpvGeometry?.();
            }
        };

        let frame = 0;
        const schedule = () => {
            if (!frame) frame = requestAnimationFrame(() => { frame = 0; updatePosition(); });
        };
        const observer = new ResizeObserver(schedule);
        observer.observe(placeholder);

        window.addEventListener('resize', schedule);

        // Immediate sync on mount, plus one-shot after the next paint so the
        // geometry reflects the settled post-commit layout.
        updatePosition();
        schedule();

        return () => {
            observer.disconnect();
            window.removeEventListener('resize', schedule);
            cancelAnimationFrame(frame);
        };
    }, [layout, activeView, syncMpvGeometry, focused]);



    // Render slot placeholder inside the layouts for in-DOM positioning
    const cell = (slot: ViewerSlot) => (
        <div 
            key={slot.id}
            id={`multiview-slot-container-${slot.id}`} 
            className="multiview-cell-container hls-cell-container"
            style={{ background: 'transparent' }}
        >
            {!slot.active && <span className="mv-empty" title={t('sendToViewer')}>{t('viewerLabel', { slot: slot.id })}</span>}
        </div>
    );

    if (layout === 'main') {
        // MPV fills the window — no cells visible
        return null;
    }

    const mainControls = (
        <>
        {!focused && activeView === 'none' && <ExpandButton onClick={() => setFocus(1)} />}
        <div className="multiview-cell-controls primary-mpv-controls" onClick={(e) => e.stopPropagation()}>
            <div className="multiview-cell-controls-left">
                <span className="multiview-cell-controls-slot">1</span>
                <span className="multiview-cell-controls-name" title={mainChannelName || t('mainPlayer')}>
                    {mainChannelName || t('mainPlayer')}
                </span>
            </div>
            <div className="multiview-cell-controls-buttons">
                <div className="multiview-cell-controls-volume" onClick={(e) => e.stopPropagation()}>
                    <button
                        className="multiview-cell-controls-btn"
                        onClick={onMainToggleMute}
                        title={mainMuted || mainVolume === 0 ? t('unmute') : t('mute')}
                    >
                        <VolumeIcon muted={mainMuted} volume={mainVolume} />
                    </button>
                    <input
                        type="range"
                        className="multiview-cell-volume-slider"
                        aria-label={t('volume')}
                        min="0"
                        max={audioMaxVolume}
                        value={mainMuted ? 0 : mainVolume}
                        onChange={(e) => onMainSetVolume(parseInt(e.target.value))}
                        title={`${mainVolume}%`}
                    />
                </div>

                <button
                    className="multiview-cell-controls-btn"
                    onClick={onMainTogglePlayPause}
                    title={mainPlaying ? t('pause') : t('play')}
                >
                    {mainPlaying ? <PauseIcon /> : <PlayIcon />}
                </button>

                <div className="multiview-cell-aspect-wrapper" {...aspectDisclosure}>
                    <button
                        className="multiview-cell-controls-btn"
                        aria-expanded={showMainAspectMenu}
                        onClick={() => setShowMainAspectMenu(v => !v)}
                        title={`${t('aspectRatio')}: ${getAspectRatioLabel(mainAspectRatio || 'fit')}`}
                    >
                        <AspectRatioIcon />
                    </button>
                    {showMainAspectMenu && (
                        <div className="multiview-cell-aspect-menu">
                            {(['fit', 'fill', 'stretch', '16:9', '4:3'] as AspectRatioMode[]).map((mode) => (
                                <button
                                    key={mode}
                                    className={`multiview-cell-aspect-item ${mainAspectRatio === mode ? 'active' : ''}`}
                                    onClick={() => {
                                        onMainSetAspectRatio?.(mode);
                                        setShowMainAspectMenu(false);
                                    }}
                                >
                                    {getAspectRatioLabel(mode)}
                                </button>
                            ))}
                        </div>
                    )}
                </div>

                <button
                    className="multiview-cell-controls-btn"
                    onClick={onMainReload}
                    title={t('reloadStream')}
                >
                    <ReloadIcon />
                </button>

                <button
                    className="multiview-cell-controls-btn danger"
                    onClick={onMainStop}
                    title={t('stop')}
                >
                    <StopIcon />
                </button>
            </div>
        </div>
        </>
    );

    const mainClass = 'layout-mpv-placeholder' + (focused === 1 ? ' layout-focused-main' : '');
    const layoutContent = (() => {
        if (layout === 'pip') {
            return (
                <div 
                    className="layout-pip-overlay" 
                    data-engine={engineMode} 
                    ref={pipDragRef}
                    style={{ display: hidden || activeView !== 'none' ? 'none' : undefined }}
                >
                    <div className="layout-pip-container">
                        <div className="mv-pip-grip" />
                        {slot2.active && (
                            <button className="mv-pip-swap" title={t('clickToSwapMain', { name: slot2.channelName })}
                                aria-label={t('clickToSwap')} onClick={event => {
                                    event.stopPropagation();
                                    onSwapWithMain(2);
                                }}>
                                <svg width="16" height="16" viewBox="0 0 16 16" stroke="currentColor" strokeWidth="1.5" fill="none" aria-hidden>
                                    <path d="M2 5h12l-3-3M14 11H2l3 3" />
                                </svg>
                            </button>
                        )}
                        <button
                            className="layout-pip-close"
                            onClick={(e) => {
                                e.stopPropagation();
                                onStop(2);
                                onSwitchLayout?.('main');
                            }}
                            title={t('closeReturnMain')}
                        >
                            <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
                                <line x1="18" y1="6" x2="6" y2="18" />
                                <line x1="6" y1="6" x2="18" y2="18" />
                            </svg>
                        </button>
                        {cell(slot2)}
                        <div className="layout-pip-resize" ref={pipResizeRef} title={t('dragToResize')} />
                    </div>
                </div>
            );
        }

        if (side > 0) {
            return (
                <div className="layout-2x2-cells" data-engine={engineMode} style={{
                    display: hidden || activeView !== 'none' ? 'none' : undefined,
                    gridTemplateColumns: `repeat(${side}, minmax(0, 1fr))`,
                    gridTemplateRows: `repeat(${side}, minmax(0, 1fr))`,
                }}>
                    <div className={mainClass + ' layout-2x2-mpv'}>{mainControls}</div>
                    {visible.map(cell)}
                </div>
            );
        }

        if (layout === 'sbs') {
            return (
                <div className="layout-sbs-cells" data-engine={engineMode} style={{ display: hidden || activeView !== 'none' ? 'none' : undefined }}>
                    <div className={mainClass + ' layout-sbs-mpv'}>
                        {mainControls}
                    </div>
                    {cell(slot2)}
                </div>
            );
        }

        if (layout === 'bigbottom') {
            // Calculate exact 16:9 height for the bottom row cells to prevent letterboxing
            const gap = 2; // matches CSS gap
            const cellW = Math.floor((window.innerWidth - (2 * gap)) / 3);
            const cellH = Math.floor(cellW * 9 / 16);

            return (
                <div 
                    className="layout-bigbottom-cells" 
                    data-engine={engineMode} 
                    style={{ 
                        display: hidden || activeView !== 'none' ? 'none' : undefined,
                        gridTemplateRows: `1fr ${cellH}px`
                    }}
                >
                    {/* Top grid row: primary MPV renders behind this placeholder.
                        Must always be rendered so layout-bottom-bar stays in grid row 2.
                        CSS removes the box-shadow curtain in HLS mode. */}
                    <div className={mainClass + ' layout-bigbottom-mpv'}>
                        {mainControls}
                    </div>
                    <div className="layout-bottom-bar">
                        {cell(slot2)}
                        {cell(slot3)}
                        {cell(slot4)}
                    </div>
                </div>
            );
        }

        return null;
    })();

    return (
        <>
            {active.map(slot => (
                <ViewerLayer key={slot.id + '-' + slot.revision + '-' + engineMode}
                    slot={slot} layout={layout} activeView={activeView} hidden={hidden} engine={engineMode}
                    focus={focused} expand={() => setFocus(slot.id)}
                    onSwapWithMain={() => onSwapWithMain(slot.id)}
                    onStop={() => onStop(slot.id)}
                    onReload={() => onReload(slot.id)}
                />
            ))}
            {focused && (
                <button className="mv-return" onClick={() => setFocus(null)} title="Esc">
                    <svg width="16" height="16" viewBox="0 0 16 16" stroke="currentColor" fill="none" strokeWidth="1.5" aria-hidden>
                        <path d="M1 1h5v5H1zM10 1h5v5h-5zM1 10h5v5H1zM10 10h5v5h-5z" />
                    </svg>
                    {t('backToOverview')} · {active.length + (mainChannelName ? 1 : 0)}
                </button>
            )}
            {layoutContent}
        </>
    );
}
