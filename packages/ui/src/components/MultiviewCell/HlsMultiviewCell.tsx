/**
 * HlsMultiviewCell — Secondary slot cell for HLS engine mode.
 *
 * Instead of positioning a native MPV window behind an overlay div, this
 * component renders a real <video> element driven by hls.js. Because the
 * video is part of the React DOM, any overlays (badges, controls, widgets)
 * can freely sit on top of it using normal z-index stacking.
 *
 * The component:
 *  - Self-manages hls.js lifecycle (create/destroy on URL change or unmount).
 *  - Falls back to native <video src> for browsers with built-in HLS (Safari).
 *  - Shows an error badge if hls.js cannot load the stream.
 *  - Exposes the same visual API as MultiviewCell (badge, controls bar, swap-on-click).
 */
import { useEffect, useRef, useState, useCallback, useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { useToolbarDisclosure } from '../../hooks/useToolbarDisclosure';
import { MultiviewCellMenu } from './MultiviewCellMenu';
import Hls from 'hls.js';
import { createHlsLoader } from '../../services/multiviewHls';
import { useSettingsStore } from '../../stores/settingsStore';
import { PlayIcon, PauseIcon, ReloadIcon, StopIcon, VolumeIcon, AspectRatioIcon } from './MultiviewIcons';
import { type AspectRatioMode, getAspectRatioLabel } from '../../services/tauri-bridge';
import './multiviewCellShared.css';
import './HlsMultiviewCell.css';

interface HlsMultiviewCellProps {
    slotId: number;
    userAgent?: string;
    onUnsupported: () => void;
    channelName: string | null;
    channelUrl: string | null;
    sourceName: string | null;
    active: boolean;
    onSwapWithMain: () => void;
    onStop: () => void;
    onReload: () => void;
    hidden?: boolean;
}

export function HlsMultiviewCell({
    slotId,
    userAgent,
    onUnsupported,
    channelName,
    channelUrl,
    sourceName,
    active,
    onSwapWithMain,
    onStop,
    onReload,
    hidden,
}: HlsMultiviewCellProps) {
    const videoRef = useRef<HTMLVideoElement>(null);
    const hlsRef = useRef<Hls | null>(null);
    const fatalRetryCountRef = useRef(0);
    const fatalRetryTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
    // Timestamp of the last fatal error, so the retry budget counts *consecutive*
    // failures within a window instead of a lifetime total. A stream that hiccups
    // once every few minutes must keep playing; only a stream that keeps failing
    // back-to-back should burn the budget and surface the error badge.
    const lastFatalAtRef = useRef(0);
    const FATAL_RETRY_WINDOW_MS = 30_000;
    const { t } = useTranslation('player');

    const [volume, setVolume] = useState(100);
    const [muted, setMuted] = useState(true);
    const [hlsError, setHlsError] = useState<string | null>(null);
    const [contextMenu, setContextMenu] = useState<{ x: number; y: number } | null>(null);
    // includeSourceInSearch is a settings-store field — subscribe instead of
    // paying an IPC getSettings round-trip on mount (mirrors MultiviewCell).
    const showSourceName = useSettingsStore((s) => s.includeSourceInSearch);

    // Destroy hls instance helper
    const destroyHls = useCallback(() => {
        if (hlsRef.current) {
            hlsRef.current.destroy();
            hlsRef.current = null;
        }
        if (videoRef.current) {
            const video = videoRef.current;
            video.pause();
            video.removeAttribute('src');
            try {
                video.load();
            } catch (e) {
                // Ignore load errors on unmounted video
            }
        }
    }, []);

    // Load / reload whenever channelUrl or hidden status changes
    useEffect(() => {
        const video = videoRef.current;
        if (!video) return;

        destroyHls();
        if (fatalRetryTimerRef.current) {
            clearTimeout(fatalRetryTimerRef.current);
            fatalRetryTimerRef.current = null;
        }
        fatalRetryCountRef.current = 0;
        lastFatalAtRef.current = 0;
        setHlsError(null);

        if (!channelUrl || !active || hidden) {
            video.pause();
            video.removeAttribute('src');
            try {
                video.load();
            } catch (e) {
                // Ignore load errors
            }
            return;
        }

        if (Hls.isSupported()) {
            // IPTV live streams are plain (non low-latency) HLS. lowLatencyMode +
            // backBufferLength flushing is a known source of repeated black-frame /
            // rebuffer loops on such streams, so keep the normal buffer path and
            // give it generous headroom for multiview cells.
            const hls = new Hls({
                loader: createHlsLoader(userAgent),
                enableWorker: true,
                capLevelToPlayerSize: true,
                startLevel: -1,
                lowLatencyMode: false,
                backBufferLength: 8,
                maxBufferLength: 12,
                maxMaxBufferLength: 24,
                maxBufferSize: 16 * 1000 * 1000,
                liveSyncDurationCount: 3,
            });
            hlsRef.current = hls;

            // Fatal-error recovery with a bounded, backed-off retry budget. The
            // previous code called startLoad()/recoverMediaError() unconditionally
            // on every fatal error, so a stream that kept failing (e.g. a .ts URL
            // rewritten to .m3u8 that the provider doesn't actually serve) looped
            // forever: video went black, retry, black, retry... with no backoff and
            // no user-visible signal. Now we pace retries and surface an error
            // badge once the budget is exhausted. The budget only counts
            // consecutive failures inside FATAL_RETRY_WINDOW_MS, so a glitchy
            // stream that occasionally drops is retried indefinitely while a
            // truly dead stream still gives up fast.
            const MAX_FATAL_RETRIES = 2;
            hls.on(Hls.Events.ERROR, (_event, data) => {
                if (!data.fatal || hlsRef.current !== hls) return;
                const code = data.response?.code;
                if (code === 401 || code === 403 || code === 404) {
                    setHlsError('HTTP ' + code);
                    destroyHls();
                    return;
                }
                if (data.details === Hls.ErrorDetails.MANIFEST_PARSING_ERROR ||
                    data.details === Hls.ErrorDetails.MANIFEST_INCOMPATIBLE_CODECS_ERROR ||
                    data.details === Hls.ErrorDetails.BUFFER_INCOMPATIBLE_CODECS_ERROR) {
                    onUnsupported();
                    return;
                }
                console.warn('[HLS Error]', data.type, data.details);

                if (data.type === Hls.ErrorTypes.NETWORK_ERROR || data.type === Hls.ErrorTypes.MEDIA_ERROR) {
                    // Start a fresh streak if the previous fatal was long ago.
                    const now = Date.now();
                    if (now - lastFatalAtRef.current > FATAL_RETRY_WINDOW_MS) {
                        fatalRetryCountRef.current = 0;
                    }
                    lastFatalAtRef.current = now;
                    fatalRetryCountRef.current += 1;
                    if (fatalRetryCountRef.current > MAX_FATAL_RETRIES) {
                        // Give up: clear any pending retry first so it can't fire
                        // startLoad() on the instance we're about to destroy.
                        if (fatalRetryTimerRef.current) {
                            clearTimeout(fatalRetryTimerRef.current);
                            fatalRetryTimerRef.current = null;
                        }
                        onUnsupported();
                        destroyHls();
                        return;
                    }
                    console.warn(
                        `[HLS Error] fatal ${data.type} (attempt ${fatalRetryCountRef.current}/${MAX_FATAL_RETRIES}), retrying with backoff`
                    );
                    if (fatalRetryTimerRef.current) clearTimeout(fatalRetryTimerRef.current);
                    // hls.js does not add backoff to manual fatal recovery; pace it
                    // ourselves so a dead stream doesn't flash black at full speed.
                    fatalRetryTimerRef.current = setTimeout(() => {
                        fatalRetryTimerRef.current = null;
                        if (hlsRef.current !== hls) return;
                        if (data.type === Hls.ErrorTypes.NETWORK_ERROR) {
                            if (hls.levels.length) hls.startLoad();
                            else hls.loadSource(channelUrl);
                        } else {
                            hls.recoverMediaError();
                        }
                    }, 1000 * fatalRetryCountRef.current);
                } else {
                    // Cannot recover (manifest/parser etc.)
                    setHlsError(`Fatal stream error: ${data.details}`);
                    destroyHls();
                }
            });

            hls.on(Hls.Events.MEDIA_ATTACHED, () => {
                if (hlsRef.current === hls) hls.loadSource(channelUrl);
            });
            hls.on(Hls.Events.MANIFEST_PARSED, () => {
                if (hlsRef.current !== hls) return;
                video.muted = true;
                void video.play().catch(() => {
                    if (hlsRef.current === hls) setPlaying(false);
                });
            });
            hls.attachMedia(video);
        } else if (video.canPlayType('application/vnd.apple.mpegurl')) {
            video.src = channelUrl;
            video.muted = true;
            void video.play().catch(() => setPlaying(false));
        } else {
            onUnsupported();
        }
        return () => {
            if (fatalRetryTimerRef.current) clearTimeout(fatalRetryTimerRef.current);
            destroyHls();
        };
    }, [channelUrl, userAgent, active, hidden, destroyHls, onUnsupported]);

    const handleMuteToggle = (e: React.MouseEvent) => {
        e.stopPropagation();
        const newMuted = !muted;
        setMuted(newMuted);
        if (videoRef.current) {
            videoRef.current.muted = newMuted;
            if (!newMuted && volume === 0) {
                setVolume(100);
                videoRef.current.volume = 1;
            }
        }
    };

    const handleVolumeChange = (e: React.ChangeEvent<HTMLInputElement>) => {
        const newVol = parseInt(e.target.value, 10);
        setVolume(newVol);
        if (videoRef.current) {
            videoRef.current.volume = newVol / 100;
        }
        if (newVol > 0 && muted) {
            setMuted(false);
            if (videoRef.current) videoRef.current.muted = false;
        }
    };

    const [playing, setPlaying] = useState(false);
    const [aspectRatio, setAspectRatio] = useState<AspectRatioMode>('fill');
    const [showAspectMenu, setShowAspectMenu] = useState(false);
    const aspectDisclosure = useToolbarDisclosure<HTMLDivElement>(showAspectMenu, setShowAspectMenu);

    const handlePlay = (e?: React.MouseEvent) => {
        e?.stopPropagation();
        videoRef.current?.play().catch(() => { });
    };

    const handlePause = (e?: React.MouseEvent) => {
        e?.stopPropagation();
        videoRef.current?.pause();
    };

    const handleTogglePlayPause = (e: React.MouseEvent) => {
        e.stopPropagation();
        if (playing) handlePause();
        else handlePlay();
    };

    const handleRightClick = (e: React.MouseEvent) => {
        e.preventDefault();
        e.stopPropagation();
        if (active) setContextMenu({ x: e.clientX, y: e.clientY });
    };

    const displayName = useMemo(() => {
        if (showSourceName && sourceName) return `[${sourceName}] ${channelName}`;
        return channelName || '';
    }, [showSourceName, sourceName, channelName]);

    return (
        <div className={`multiview-cell-container hls-cell-container${active ? ' hls-cell-active' : ''}`}>
            {/* Real <video> element — visible to the browser compositor */}
            <video
                ref={videoRef}
                className="hls-cell-video"
                style={{ objectFit: aspectRatio === 'fill' ? 'cover' : aspectRatio === 'stretch' ? 'fill' : 'contain' }}
                muted
                playsInline
                onPlay={() => setPlaying(true)}
                onPause={() => setPlaying(false)}
            />

            {/* Transparent interaction overlay — same id used by geometry helpers */}
            <div
                id={`mpv-video-rect-${slotId}`}
                className={`multiview-cell hls-cell-overlay ${active ? 'multiview-cell-active' : 'multiview-cell-empty'}`}
                onClick={() => { if (active) onSwapWithMain(); }}
                onContextMenu={(e) => { e.preventDefault(); if (active) setContextMenu({ x: e.clientX, y: e.clientY }); }}
                title={active ? t('clickToSwapMain', { name: displayName }) : t('sendToViewer')}
            >
                {/* Empty slot placeholder */}
                {!active && (
                    <div className="multiview-cell-overlay">
                        <div className="multiview-cell-slot-icon">
                            <svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5">
                                <rect x="2" y="7" width="20" height="15" rx="2" />
                                <polyline points="17 2 12 7 7 2" />
                            </svg>
                        </div>
                        <span className="multiview-cell-slot-label">{t('viewerLabel', { slot: slotId })}</span>
                        <span className="multiview-cell-hint">{t('sendToViewer')}</span>
                        <span className="hls-badge">HLS</span>
                    </div>
                )}

                {/* Active: channel name badge (shows on hover via CSS) */}
                {active && !hlsError && (
                    <div className="multiview-cell-badge">
                        <span className="multiview-cell-name">{displayName}</span>
                        <span className="multiview-cell-swap-hint">{t('clickToSwap')}</span>
                        <span className="hls-badge">HLS</span>
                    </div>
                )}
            </div>

            {/* Error badge — sits above the video, below controls bar */}
            {active && hlsError && (
                <div className="hls-error-badge">
                    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                        <circle cx="12" cy="12" r="10" />
                        <line x1="12" y1="8" x2="12" y2="12" />
                        <line x1="12" y1="16" x2="12.01" y2="16" />
                    </svg>
                    <span>{hlsError}</span>
                    <span className="hls-error-name">{displayName}</span>
                </div>
            )}

            {/* Dedicated clean borderless controls overlay at bottom of cell */}
            {active && (
                <div className="multiview-cell-controls" onClick={(e) => e.stopPropagation()} onContextMenu={handleRightClick}>
                    <div className="multiview-cell-controls-left">
                        <span className="multiview-cell-controls-slot">{slotId}</span>
                        <span className="multiview-cell-controls-name" title={displayName}>{displayName}</span>
                    </div>
                    <div className="multiview-cell-controls-buttons">
                        <div className="multiview-cell-controls-volume" onClick={(e) => e.stopPropagation()}>
                            <button
                                className="multiview-cell-controls-btn"
                                onClick={handleMuteToggle}
                                title={muted || volume === 0 ? t('unmute') : t('mute')}
                            >
                                <VolumeIcon muted={muted} volume={volume} />
                            </button>
                            <input
                                type="range"
                                min="0"
                                max="100"
                                value={muted ? 0 : volume}
                                onChange={handleVolumeChange}
                                className="multiview-cell-volume-slider"
                                aria-label={t('volume')}
                                title={`${volume}%`}
                            />
                        </div>

                        <button
                            className="multiview-cell-controls-btn"
                            onClick={handleTogglePlayPause}
                            title={playing ? t('pause') : t('play')}
                        >
                            {playing ? <PauseIcon /> : <PlayIcon />}
                        </button>

                        <div className="multiview-cell-aspect-wrapper" {...aspectDisclosure}>
                            <button
                                className="multiview-cell-controls-btn"
                                aria-expanded={showAspectMenu}
                                onClick={() => setShowAspectMenu(v => !v)}
                                title={`${t('aspectRatio')}: ${getAspectRatioLabel(aspectRatio)}`}
                            >
                                <AspectRatioIcon />
                            </button>
                            {showAspectMenu && (
                                <div className="multiview-cell-aspect-menu">
                                    {(['fit', 'fill', 'stretch', '16:9', '4:3'] as AspectRatioMode[]).map((mode) => (
                                        <button
                                            key={mode}
                                            className={`multiview-cell-aspect-item ${aspectRatio === mode ? 'active' : ''}`}
                                            onClick={() => {
                                                setAspectRatio(mode);
                                                setShowAspectMenu(false);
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
                            onClick={(e) => {
                                e.stopPropagation();
                                onReload();
                            }}
                            title={t('reloadStream')}
                        >
                            <ReloadIcon />
                        </button>

                        <button
                            className="multiview-cell-controls-btn danger"
                            onClick={(e) => {
                                e.stopPropagation();
                                onStop();
                            }}
                            title={t('stop')}
                        >
                            <StopIcon />
                        </button>
                    </div>
                </div>
            )}

            {contextMenu && (
                <MultiviewCellMenu
                    position={contextMenu}
                    channelName={channelName}
                    onPlay={() => { videoRef.current?.play().catch(() => {}); setContextMenu(null); }}
                    onPause={() => { videoRef.current?.pause(); setContextMenu(null); }}
                    onReload={() => { onReload(); setContextMenu(null); }}
                    onStop={() => { onStop(); setContextMenu(null); }}
                    onClose={() => setContextMenu(null)}
                />
            )}
        </div>
    );
}
