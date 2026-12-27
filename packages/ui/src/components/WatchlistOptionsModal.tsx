import { useState, useCallback, useEffect } from 'react';
import { DialogSurface } from './common/DialogSurface';
import { createPortal } from 'react-dom';
import type { StoredProgram, StoredChannel, WatchlistOptions } from '../db';
import type { WatchlistItem } from '../db';
import { useEpgClockFormat } from '../stores/uiStore';
import { formatTime } from '../utils/dateTime';
import { useTranslation } from 'react-i18next';
import i18n from '../i18n';
import './WatchlistOptionsModal.css';

interface WatchlistOptionsModalProps {
  isOpen: boolean;
  program: StoredProgram | null;
  channel: StoredChannel | null;
  existingItem?: WatchlistItem | null;
  onConfirm: (options: WatchlistOptions) => void;
  onCancel: () => void;
}

export function WatchlistOptionsModal({
  isOpen,
  program,
  channel,
  existingItem,
  onConfirm,
  onCancel,
}: WatchlistOptionsModalProps) {
  useTranslation();
  const epgClockFormat = useEpgClockFormat();
  const [reminderEnabled, setReminderEnabled] = useState(true);
  const [reminderMinutes, setReminderMinutes] = useState(0);
  const [autoswitchEnabled, setAutoswitchEnabled] = useState(false);
  const [autoswitchSeconds, setAutoswitchSeconds] = useState(0);

  const isEditMode = !!existingItem;

  // Reset defaults when opening
  useEffect(() => {
    if (isOpen) {
      if (existingItem) {
        // Edit mode - use existing values
        setReminderEnabled(existingItem.reminder_enabled);
        setReminderMinutes(existingItem.reminder_minutes);
        setAutoswitchEnabled(existingItem.autoswitch_enabled);
        setAutoswitchSeconds(existingItem.autoswitch_seconds_before ?? 0);
      } else {
        // Add mode - use defaults
        setReminderEnabled(true);
        setReminderMinutes(0);
        setAutoswitchEnabled(false);
        setAutoswitchSeconds(0);
      }
    }
  }, [isOpen, existingItem]);

  const handleConfirm = useCallback(() => {
    onConfirm({
      reminder_enabled: reminderEnabled,
      reminder_minutes: reminderMinutes,
      autoswitch_enabled: autoswitchEnabled,
      autoswitch_seconds_before: autoswitchSeconds,
    });
  }, [onConfirm, reminderEnabled, reminderMinutes, autoswitchEnabled, autoswitchSeconds]);

  if (!isOpen || !program || !channel) return null;

  const formatEpgTime = (timestamp: number | Date) => {
    const date = timestamp instanceof Date ? timestamp : new Date(timestamp);
    return formatTime(date, { hour: '2-digit', minute: '2-digit', hour12: epgClockFormat !== '24h' });
  };

  return createPortal(
    <div className="watchlist-modal-overlay" onClick={e => { if (e.target === e.currentTarget) onCancel(); }}>
      <DialogSurface className="watchlist-modal" label={isEditMode ? i18n.t('common:editWatchlistSettings') : i18n.t('common:addToWatchlist')} onDismiss={onCancel}>
        <div className="watchlist-modal-header">
          <h3>{isEditMode ? i18n.t('common:editWatchlistSettings') : i18n.t('common:addToWatchlist')}</h3>
          <button className="watchlist-modal-close" aria-label={i18n.t('common:close')} onClick={onCancel}>
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
              <line x1="18" y1="6" x2="6" y2="18" />
              <line x1="6" y1="6" x2="18" y2="18" />
            </svg>
          </button>
        </div>

        <div className="watchlist-modal-body">
          {/* Program Info */}
          <div className="watchlist-program-info">
            <div className="watchlist-program-title">{program.title}</div>
            <div className="watchlist-program-channel">{channel.name}</div>
            <div className="watchlist-program-time">
              {formatEpgTime(new Date(program.start))} - {formatEpgTime(new Date(program.end))}
            </div>
          </div>

          {/* Reminder Section */}
          <div className="watchlist-option-section">
            <label className="watchlist-option-label">
              <input
                type="checkbox"
                checked={reminderEnabled}
                onChange={(e) => setReminderEnabled(e.target.checked)}
              />
              <span className="watchlist-option-text">🔔 {i18n.t('tvShows:setReminder')}</span>
            </label>

            {reminderEnabled && (
              <div className="watchlist-option-detail">
                <label htmlFor="watchlist-reminder-minutes">{i18n.t('tvShows:remindMe')}</label>
                <div className="watchlist-reminder-input">
                  <input
                    type="number"
                    min="0"
                    max="120"
                    id="watchlist-reminder-minutes"
                    value={reminderMinutes}
                    onChange={(e) => setReminderMinutes(Math.max(0, Math.min(120, parseInt(e.target.value) || 0)))}
                  />
                  <span>{i18n.t('common:minutesBeforeStart')}</span>
                </div>
                {reminderMinutes === 0 && (
                  <span className="watchlist-hint">{i18n.t('tvShows:atProgramStart')}</span>
                )}
              </div>
            )}
          </div>

          {/* AutoSwitch Section */}
          <div className="watchlist-option-section">
            <label className="watchlist-option-label">
              <input
                type="checkbox"
                checked={autoswitchEnabled}
                onChange={(e) => setAutoswitchEnabled(e.target.checked)}
              />
              <span className="watchlist-option-text">🔄 {i18n.t('tvShows:autoSwitchChannel')}</span>
            </label>

            {autoswitchEnabled && (
              <div className="watchlist-option-detail">
                <label htmlFor="watchlist-switch-seconds">{i18n.t('common:autoSwitch')}</label>
                <div className="watchlist-reminder-input">
                  <input
                    type="number"
                    min="0"
                    max="300"
                    id="watchlist-switch-seconds"
                    value={autoswitchSeconds}
                    onChange={(e) => setAutoswitchSeconds(Math.max(0, Math.min(300, parseInt(e.target.value) || 0)))}
                  />
                  <span>{i18n.t('common:secondsBeforeProgramStart')}</span>
                </div>
                {autoswitchSeconds === 0 ? (
                  <span className="watchlist-hint">{i18n.t('tvShows:atProgramStart')}</span>
                ) : (
                  <span className="watchlist-hint">
                    {i18n.t('tvShows:willSwitchEarly', { channel: channel.name, seconds: autoswitchSeconds })}
                  </span>
                )}
              </div>
            )}
          </div>
        </div>

        <div className="watchlist-modal-footer">
          <button className="watchlist-btn secondary" onClick={onCancel}>
            {i18n.t('common:cancel')}
          </button>
          <button className="watchlist-btn primary" onClick={handleConfirm}>
            {isEditMode ? i18n.t('common:saveChanges') : i18n.t('common:addToWatchlist')}
          </button>
        </div>
      </DialogSurface>
    </div>,
    document.body
  );
}
