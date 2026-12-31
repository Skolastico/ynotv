import { secondaryIds } from '../utils/multiview';
import { useEffect, useMemo } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import type { LayoutMode, ViewerSlot } from '../hooks/useMultiview';
import { applyTvFocus } from '../services/spatialNavigation';
import { DialogSurface } from './common/DialogSurface';
import './MultiviewPlayTargetPicker.css';

interface MultiviewPlayTargetPickerProps {
  title: string | null;
  /** Current multiview layout — decides which slots exist as targets. */
  layout: LayoutMode;
  /** Live slot state — lets each button show what's playing there now. */
  slots?: ViewerSlot[];
  /** Currently playing main channel name (for the Main Player button). */
  mainChannelName?: string | null;
  onSelect: (slotId: number) => void;
  onClose: () => void;
}

/**
 * "Send to screen" picker. When live-sports play actions happen while a
 * multiview layout is active, the stream could go to the main player or to
 * any secondary slot — this modal lets the user choose before playing.
 *
 * Classed `multiview-target-modal` (recognized by the spatial-nav modal
 * system) with a `.game-detail-close` close button, so controller/remote
 * users can navigate it and Back closes it.
 */
export function MultiviewPlayTargetPicker({
  title: channelName,
  layout,
  slots,
  mainChannelName,
  onSelect,
  onClose,
}: MultiviewPlayTargetPickerProps) {
  const { t } = useTranslation(['sports', 'player']);

  const slotTargets = useMemo(() => secondaryIds(layout), [layout]);

  // Drop the D-pad highlight on the first target when opened (controller
  // flows), so users can press OK / Down without a dead first press.
  useEffect(() => {
    if (!channelName) return;
    if (!document.body.classList.contains('tv-nav-active')) return;
    const first = document.querySelector<HTMLElement>('.mvtp-target');
    if (first) applyTvFocus(first);
  }, [channelName]);

  if (!channelName) return null;

  // "Screen 2 — ESPN" style label: the channel name is appended outside the
  // translation so no locale placeholders are involved.
  const slotLabel = (slotId: number) => {
    const base = t('sports:screenNum', { num: slotId, defaultValue: `Screen ${slotId}` });
    const slot = slots?.find((s) => s.id === slotId);
    const playing = slot?.active ? slot.channelName : null;
    return playing ? `${base} — ${playing}` : base;
  };

  const mainLabel = mainChannelName ? `${t('player:mainPlayer', 'Main Player')} — ${mainChannelName}` : t('player:mainPlayer', 'Main Player');

  return createPortal(
    <div
      className="mvtp-overlay"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <DialogSurface
        className="mvtp-modal multiview-target-modal"
        label={t('sports:sendToScreen', 'Send to screen')}
        onDismiss={onClose}
      >
        <div className="mvtp-header">
          <div className="mvtp-title-row">
            <span className="mvtp-title">{t('sports:sendToScreen', 'Send to screen')}</span>
          </div>
          <button
            className="game-detail-close mvtp-close"
            onClick={onClose}
            title={t('sports:close', 'Close')}
            aria-label={t('sports:close', 'Close')}
          >
            <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
              <line x1="18" y1="6" x2="6" y2="18" />
              <line x1="6" y1="6" x2="18" y2="18" />
            </svg>
          </button>
        </div>

        <div className="mvtp-channel" title={channelName}>
          {channelName}
        </div>

        <div className="mvtp-targets">
          <button className="mvtp-target mvtp-main" title={mainLabel} onClick={() => onSelect(1)}>
            <span className="mvtp-target-slot">1</span>
            <span className="mvtp-target-label">{mainLabel}</span>
          </button>
          {slotTargets.map((slotId) => (
            <button
              key={slotId}
              className="mvtp-target"
              title={slotLabel(slotId)}
              onClick={() => onSelect(slotId)}
            >
              <span className="mvtp-target-slot">{slotId}</span>
              <span className="mvtp-target-label">{slotLabel(slotId)}</span>
            </button>
          ))}
        </div>
      </DialogSurface>
    </div>,
    document.body
  );
}
