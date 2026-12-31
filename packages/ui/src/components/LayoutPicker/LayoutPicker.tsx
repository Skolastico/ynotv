import { gridSide, type LayoutPreset } from '../../utils/multiview';
import { useState, useEffect } from 'react';
import { useToolbarDisclosure } from '../../hooks/useToolbarDisclosure';
import { useTranslation } from 'react-i18next';
import { LayoutMode, type MultiviewEngineMode } from '../../hooks/useMultiview';
import './LayoutPicker.css';

interface LayoutPickerProps {
    currentLayout: LayoutMode;
    onSelect: (layout: LayoutMode) => void;
    engineMode: MultiviewEngineMode;
    onEngineChange: (mode: MultiviewEngineMode) => void;
    isHeroPage?: boolean;
    presets: LayoutPreset[];
    canSave: boolean;
    onSave: (name: string) => boolean;
    onRestore: (preset: LayoutPreset) => void;
    onRemove: (name: string) => void;
    onOpenChange?: (open: boolean) => void;
}

const LAYOUTS: { mode: LayoutMode; labelKey: string; descKey: string }[] = [
    {
        mode: 'main',
        labelKey: 'layoutMain',
        descKey: 'layoutMainDesc',
    },
    {
        mode: 'pip',
        labelKey: 'layoutPip',
        descKey: 'layoutPipDesc',
    },
    {
        mode: 'sbs',
        labelKey: 'layoutSbs',
        descKey: 'layoutSbsDesc',
    },
    {
        mode: 'bigbottom',
        labelKey: 'layoutBigBottom',
        descKey: 'layoutBigBottomDesc',
    },
    {
        mode: '2x2',
        labelKey: 'layout2x2',
        descKey: 'layout2x2Desc',
    },
    { mode: '3x3', labelKey: 'layout2x2', descKey: 'layout2x2Desc' },
    { mode: '4x4', labelKey: 'layout2x2', descKey: 'layout2x2Desc' },
];

export function LayoutPicker({ currentLayout, onSelect, engineMode, onEngineChange, onOpenChange, presets, onSave, onRestore, onRemove, canSave }: LayoutPickerProps) {
    const { t, i18n } = useTranslation('player');
    const [name, setName] = useState('');
    const [confirm, setConfirm] = useState('');
    const canSubmit = canSave && name.trim() && !presets.some(p => p.name === name.trim());
    const label = (mode: LayoutMode) => {
        const size = gridSide(mode);
        return size > 2 ? size + ' × ' + size : t((LAYOUTS.find(l => l.mode === mode)?.labelKey || 'layoutMain') as never);
    };
    const [open, setOpen] = useState(false);
    const disclosure = useToolbarDisclosure<HTMLDivElement>(open, setOpen);

    useEffect(() => {
        onOpenChange?.(open);
        if (!open) { setName(''); setConfirm(''); }
    }, [open, onOpenChange]);

    const handleSelect = (mode: LayoutMode) => {
        onSelect(mode);
        setOpen(false);
        disclosure.ref.current?.querySelector('button')?.focus({ preventScroll: true });
    };

    return (
        <div className="layout-picker" {...disclosure}>
            <button
                className={`layout-picker-btn title-bar-settings-btn ${currentLayout !== 'main' ? 'layout-picker-btn-active' : ''}`}
                aria-expanded={open}
                onClick={() => setOpen(o => !o)}
                title={t('layoutLabel', { layout: label(currentLayout) })}
            >
                <LayoutIcon mode={currentLayout} />
            </button>

            {open && (
                <div className="layout-picker-dropdown">
                    <div className="layout-picker-header">{t('viewLayout')}</div>

                    {/* Viewer Engine toggle */}
                    <div className="lp-engine-row">
                        <span className="lp-engine-label">{t('viewerEngine')}</span>
                        <div className="lp-engine-pills">
                            <button
                                className={`lp-engine-pill ${engineMode === 'mpv_canvas' ? 'lp-engine-pill-active lp-engine-pill-canvas-active' : ''}`}
                                aria-pressed={engineMode === 'mpv_canvas'}
                                onClick={() => onEngineChange('mpv_canvas')}
                                title={t('mpvInDom')}
                            >
                                MPV
                            </button>
                            <button
                                className={`lp-engine-pill lp-engine-pill-hls ${engineMode === 'hls' ? 'lp-engine-pill-active lp-engine-pill-hls-active' : ''}`}
                                aria-pressed={engineMode === 'hls'}
                                onClick={() => onEngineChange('hls')}
                                title={t('hlsInBrowser')}
                            >
                                HLS
                            </button>
                        </div>
                    </div>

                    <div className="layout-picker-divider" />

                    {presets.length > 0 && (
                        <section aria-label={t('savedLayouts')}>
                            <div className="layout-picker-header">{t('savedLayouts')}</div>
                            {presets.map(preset => (
                                <div key={preset.name} className="lp-saved">
                                    <button className="layout-picker-option" title={preset.name}
                                        onClick={() => { onRestore(preset); setOpen(false); }}>
                                        <LayoutPreview mode={preset.layout} />
                                        <span className="lp-saved-name">{preset.name}</span>
                                    </button>
                                    <button type="button" className="lp-remove"
                                        title={i18n.t('common:delete') + ' ' + preset.name}
                                        aria-label={i18n.t('common:delete') + ' ' + preset.name}
                                        onClick={() => {
                                            if (confirm === preset.name) { onRemove(preset.name); setConfirm(''); }
                                            else setConfirm(preset.name);
                                        }}
                                        onBlur={() => setConfirm('')}>
                                        {confirm === preset.name ? i18n.t('common:delete') : '×'}
                                    </button>
                                </div>
                            ))}
                            <div className="layout-picker-divider" />
                        </section>
                    )}
                    {LAYOUTS.map(layout => (
                        <button
                            key={layout.mode}
                            aria-pressed={layout.mode === currentLayout}
                            className={`layout-picker-option ${layout.mode === currentLayout ? 'layout-picker-option-active' : ''}`}
                            onClick={() => handleSelect(layout.mode)}
                        >
                            <div className="layout-picker-preview-wrap">
                                <LayoutPreview mode={layout.mode} />
                            </div>
                            <div className="layout-picker-option-text">
                                <span className="layout-picker-option-label">{label(layout.mode)}</span>
                                <span className="layout-picker-option-desc">{gridSide(layout.mode) > 2
                                    ? t('gridSize', { total: gridSide(layout.mode) ** 2 }) : t(layout.descKey as never)}</span>
                            </div>
                            {layout.mode === currentLayout && (
                                <span className="layout-picker-check">✓</span>
                            )}
                        </button>
                    ))}
                    {canSave && (
                        <form className="lp-save" onSubmit={event => {
                            event.preventDefault();
                            if (canSubmit && onSave(name)) setName('');
                        }}>
                            <input maxLength={60} value={name} onChange={event => setName(event.target.value)}
                                placeholder={t('layoutName')} aria-label={t('layoutName')} />
                            <button type="submit" disabled={!canSubmit}>{i18n.t('common:save')}</button>
                        </form>
                    )}
                </div>
            )}
        </div>
    );
}

// The button icon changes based on current layout
function LayoutIcon({ mode }: { mode: LayoutMode }) {
    if (mode === 'main') {
        // Single square
        return (
            <svg width="16" height="16" viewBox="0 0 16 16" fill="none" xmlns="http://www.w3.org/2000/svg">
                <rect x="2" y="2" width="12" height="12" rx="1.5" fill="currentColor" opacity="0.85" />
            </svg>
        );
    }
    if (mode === 'pip') {
        // Large square + small pip
        return (
            <svg width="16" height="16" viewBox="0 0 16 16" fill="none" xmlns="http://www.w3.org/2000/svg">
                <rect x="1" y="1" width="14" height="14" rx="1.5" fill="currentColor" opacity="0.4" />
                <rect x="8.5" y="8.5" width="6" height="5" rx="1" fill="currentColor" opacity="0.9" />
            </svg>
        );
    }
    if (mode === 'sbs') {
        // Side by side
        return (
            <svg width="16" height="16" viewBox="0 0 16 16" fill="none" xmlns="http://www.w3.org/2000/svg">
                <rect x="1" y="4" width="6.5" height="8" rx="1" fill="currentColor" opacity="0.9" />
                <rect x="8.5" y="4" width="6.5" height="8" rx="1" fill="currentColor" opacity="0.5" />
            </svg>
        );
    }
    if (gridSide(mode)) {
        // 4-cell grid
        return (
            <svg width="16" height="16" viewBox="0 0 16 16" fill="none" xmlns="http://www.w3.org/2000/svg">
                <rect x="1" y="1" width="6" height="6" rx="1" fill="currentColor" opacity="0.9" />
                <rect x="9" y="1" width="6" height="6" rx="1" fill="currentColor" opacity="0.5" />
                <rect x="1" y="9" width="6" height="6" rx="1" fill="currentColor" opacity="0.5" />
                <rect x="9" y="9" width="6" height="6" rx="1" fill="currentColor" opacity="0.5" />
            </svg>
        );
    }
    // bigbottom
    return (
        <svg width="16" height="16" viewBox="0 0 16 16" fill="none" xmlns="http://www.w3.org/2000/svg">
            <rect x="1" y="1" width="14" height="9" rx="1" fill="currentColor" opacity="0.9" />
            <rect x="1" y="12" width="4" height="3" rx="0.75" fill="currentColor" opacity="0.5" />
            <rect x="6" y="12" width="4" height="3" rx="0.75" fill="currentColor" opacity="0.5" />
            <rect x="11" y="12" width="4" height="3" rx="0.75" fill="currentColor" opacity="0.5" />
        </svg>
    );
}

// Small grid preview in dropdown
function LayoutPreview({ mode }: { mode: LayoutMode }) {
    return (
        <div className="layout-preview">
            {mode === 'main' && (
                <div className="lp-main">
                    <div className="lp-cell lp-cell-main" />
                </div>
            )}
            {mode === 'pip' && (
                <div className="lp-pip">
                    <div className="lp-cell lp-cell-main" />
                    <div className="lp-cell lp-cell-pip" />
                </div>
            )}
            {mode === 'sbs' && (
                <div className="lp-sbs">
                    <div className="lp-cell lp-cell-main" />
                    <div className="lp-cell lp-cell-secondary" />
                </div>
            )}
            {gridSide(mode) > 0 && (
                <div className="lp-grid-2x2" style={{
                    gridTemplateColumns: `repeat(${gridSide(mode)}, 1fr)`,
                    gridTemplateRows: `repeat(${gridSide(mode)}, 1fr)`,
                }}>
                    {Array.from({ length: gridSide(mode) ** 2 }, (_, index) =>
                        <div key={index} className={index ? 'lp-cell lp-cell-secondary' : 'lp-cell lp-cell-main'} />)}
                </div>
            )}
            {mode === 'bigbottom' && (
                <div className="lp-bigbottom">
                    <div className="lp-cell lp-cell-main" />
                    <div className="lp-bottom-row">
                        <div className="lp-cell lp-cell-secondary" />
                        <div className="lp-cell lp-cell-secondary" />
                        <div className="lp-cell lp-cell-secondary" />
                    </div>
                </div>
            )}
        </div>
    );
}
