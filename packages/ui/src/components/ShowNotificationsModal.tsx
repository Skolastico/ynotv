import { useState, useCallback, useEffect } from 'react';
import { DialogSurface } from './common/DialogSurface';
import { episodeStart, upcomingBroadcasts } from './TVCalendarEpisodes';
import { createPortal } from 'react-dom';
import { addToWatchlist, db, type WatchlistOptions, type StoredChannel } from '../db';
import { useTranslation } from 'react-i18next';
import i18n from '../i18n';
import { formatDate } from '../utils/dateTime';
import './ShowNotificationsModal.css';

interface Episode {
  id: number;
  name?: string;
  season?: number;
  number?: number;
  airdate?: string;
  airtime?: string;
  airstamp?: string;
  runtime?: number;
  summary?: string;
}

interface ShowNotificationsModalProps {
  isOpen: boolean;
  showName: string;
  channelName: string | null;
  episodes: Episode[];
  onConfirm: (addedCount: number, reminderEnabled: boolean, reminderMinutes: number, autoswitchEnabled: boolean, autoswitchSeconds: number) => void;
  onCancel: () => void;
  /** If true, modal only collects settings and returns them without adding to watchlist. Caller is responsible for adding. */
  configureOnly?: boolean;
}

export function ShowNotificationsModal({
  isOpen,
  showName,
  channelName,
  episodes,
  onConfirm,
  onCancel,
  configureOnly = false,
}: ShowNotificationsModalProps) {
  const { t } = useTranslation('tvShows');
  const [reminderEnabled, setReminderEnabled] = useState(true);
  const [reminderMinutes, setReminderMinutes] = useState(5);
  const [autoswitchEnabled, setAutoswitchEnabled] = useState(false);
  const [autoswitchSeconds, setAutoswitchSeconds] = useState(30);
  const [isAdding, setIsAdding] = useState(false);
  const [channel, setChannel] = useState<StoredChannel | null>(null);
  const [channelError, setChannelError] = useState<string | null>(null);

  const [addError, setAddError] = useState(false);

  useEffect(() => {
    if (!isOpen) return;
    let active = true;
    setChannel(null);
    setChannelError(null);
    setAddError(false);
    if (!channelName) return;
    const name = channelName.toLowerCase();
    db.channels.toArray().then(channels => {
      if (!active) return;
      const match = channels.find(c => c.name.toLowerCase() === name);
      if (match) setChannel(match);
      else setChannelError(t('channelNotFound', { name: channelName }));
    }).catch(() => {
      if (active) setChannelError(t('failedToLookupChannel'));
    });
    return () => { active = false; };
  }, [isOpen, channelName, t]);

  const handleConfirm = useCallback(async () => {
    if (!channel) {
      setChannelError(t('noChannelSetForShow'));
      return;
    }

    const upcomingEpisodes = upcomingBroadcasts(episodes);

    // If configureOnly mode, just return settings without adding
    if (configureOnly) {
      onConfirm(upcomingEpisodes.length, reminderEnabled, reminderMinutes, autoswitchEnabled, autoswitchSeconds);
      return;
    }

    const options: WatchlistOptions = {
      reminder_enabled: reminderEnabled,
      reminder_minutes: reminderMinutes,
      autoswitch_enabled: autoswitchEnabled,
      autoswitch_seconds_before: autoswitchSeconds,
    };

    setAddError(false);
    setIsAdding(true);
    let addedCount = 0;

    try {
      for (const episode of upcomingEpisodes) {
        // Create a synthetic program object for the watchlist
        const startTime = episodeStart(episode);

        const endTime = startTime + (episode.runtime || 60) * 60 * 1000;

        // Create synthetic program ID
        const programId = `myshows_${showName}_${episode.id}_${episode.airdate || 'unknown'}`;

        // Construct title with NEW indicator and show name
        const episodeTitle = episode.name || `Episode ${episode.number}`;
        const fullTitle = `*NEW* ${showName} - ${episodeTitle} (From My Shows)`;

        // Construct description
        let description = episode.summary || '';
        if (episode.season && episode.number) {
          description = `S${episode.season}E${episode.number}${description ? ' - ' + description : ''}`;
        }

        const syntheticProgram = {
          id: programId,
          stream_id: channel.stream_id,
          title: fullTitle,
          description: description,
          start: new Date(startTime),
          end: new Date(endTime),
          source_id: channel.source_id,
        };

        const added = await addToWatchlist(syntheticProgram, channel, options);
        if (added) {
          addedCount++;
        }
      }

      onConfirm(addedCount, reminderEnabled, reminderMinutes, autoswitchEnabled, autoswitchSeconds);
    } catch (error) {
      setAddError(true);
      console.error('[ShowNotificationsModal] Failed to add episodes:', error);
    } finally {
      setIsAdding(false);
    }
  }, [channel, reminderEnabled, reminderMinutes, autoswitchEnabled, autoswitchSeconds, episodes, showName, onConfirm, configureOnly]);

  if (!isOpen) return null;

  const upcoming = upcomingBroadcasts(episodes);
  const upcomingCount = upcoming.length;
  const dismiss = () => { if (!isAdding) onCancel(); };

  return createPortal(
    <div className="show-notifications-overlay" onClick={e => { if (e.target === e.currentTarget) dismiss(); }}>
      <DialogSurface className="show-notifications-modal" label={configureOnly ? t('autoAddSettings') : t('notifications')} onDismiss={dismiss}>
        <div className="show-notifications-header">
          <h3>{configureOnly ? `⚙️ ${t('autoAddSettings')}` : `🔔 ${t('notifications')}`}</h3>
          <button className="show-notifications-close" aria-label={i18n.t('common:close')} onClick={isAdding ? undefined : onCancel} disabled={isAdding}>
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
              <line x1="18" y1="6" x2="6" y2="18" />
              <line x1="6" y1="6" x2="18" y2="18" />
            </svg>
          </button>
        </div>

        <div className="show-notifications-body">
          {/* Show Info */}
          <div className="show-notifications-info">
            <div className="show-notifications-show-name">{showName}</div>
            <div className="show-notifications-channel">
              {channelName ? t('channelLabel', { name: channelName }) : t('noChannelSet')}
            </div>
            <div className="show-notifications-count">
              {configureOnly
                ? t('willAutoAdd', { count: upcomingCount })
                : t('willAddToWatchlist', { count: upcomingCount })}
            </div>
            {channelError && (
              <div className="show-notifications-error">{channelError}</div>
            )}
          </div>

          {/* Episodes Preview */}
          {upcomingCount > 0 && (
            <div className="show-notifications-preview">
              <h4>{t('upcomingEpisodesLabel')}</h4>
              <div className="show-notifications-episodes-list">
                {upcoming.slice(0, 5).map((ep, idx) => (
                  <div key={ep.id} className="show-notifications-episode-item">
                    <span className="show-notifications-episode-new">*NEW*</span>
                    <span className="show-notifications-episode-title">
                      {ep.name || t('episodeNumber', { number: ep.number })}
                      {ep.season && ep.number && (
                        <span className="show-notifications-episode-se">S{ep.season}E{ep.number}</span>
                      )}
                    </span>
                    <span className="show-notifications-episode-date">
                      {formatDate(new Date(episodeStart(ep)), {
                        month: 'short',
                        day: 'numeric'
                      })}
                    </span>
                  </div>
                ))}
                {upcomingCount > 5 && (
                  <div className="show-notifications-episode-more">
                    {t('moreEpisodes', { count: upcomingCount - 5 })}
                  </div>
                )}
              </div>
            </div>
          )}

          {/* Options */}
          {(configureOnly || upcomingCount > 0) && channel && (
            <>
              {/* Reminder Section */}
              <div className="show-notifications-option-section">
                <label className="show-notifications-option-label">
                  <input
                    type="checkbox"
                    checked={reminderEnabled}
                    onChange={(e) => setReminderEnabled(e.target.checked)}
                    disabled={isAdding}
                  />
                  <span className="show-notifications-option-text">🔔 {t('setReminder')}</span>
                </label>

                {reminderEnabled && (
                  <div className="show-notifications-option-detail">
                    <label htmlFor="notifications-reminder">{t('remindMe')}</label>
                    <div className="show-notifications-reminder-input">
                      <input
                        type="number"
                        min="0"
                        id="notifications-reminder"
                        max="120"
                        value={reminderMinutes}
                        onChange={(e) => setReminderMinutes(Math.max(0, Math.min(120, parseInt(e.target.value) || 0)))}
                        disabled={isAdding}
                      />
                      <span>{t('minutesBeforeStart')}</span>
                    </div>
                    {reminderMinutes === 0 && (
                      <span className="show-notifications-hint">{t('atProgramStart')}</span>
                    )}
                  </div>
                )}
              </div>

              {/* AutoSwitch Section */}
              <div className="show-notifications-option-section">
                <label className="show-notifications-option-label">
                  <input
                    type="checkbox"
                    checked={autoswitchEnabled}
                    onChange={(e) => setAutoswitchEnabled(e.target.checked)}
                    disabled={isAdding}
                  />
                  <span className="show-notifications-option-text">🔄 {t('autoSwitchChannel')}</span>
                </label>

                {autoswitchEnabled && (
                  <div className="show-notifications-option-detail">
                    <label htmlFor="notifications-switch">{t('autoSwitch')}</label>
                    <div className="show-notifications-reminder-input">
                      <input
                        type="number"
                        min="0"
                        id="notifications-switch"
                        max="300"
                        value={autoswitchSeconds}
                        onChange={(e) => setAutoswitchSeconds(Math.max(0, Math.min(300, parseInt(e.target.value) || 0)))}
                        disabled={isAdding}
                      />
                      <span>{t('secondsBeforeStart')}</span>
                    </div>
                    {autoswitchSeconds === 0 ? (
                      <span className="show-notifications-hint">{t('atProgramStart')}</span>
                    ) : (
                      <span className="show-notifications-hint">
                        {t('willSwitchEarly', { channel: channelName, seconds: autoswitchSeconds })}
                      </span>
                    )}
                  </div>
                )}
              </div>
            </>
          )}

          {upcomingCount === 0 && (
            <div className="show-notifications-no-episodes">
              {t('noUpcomingForShow')}
            </div>
          )}
        </div>

        {addError && <div role="alert" className="show-notifications-error">{i18n.t('common:unknownErrorOccurred')}</div>}
        <div className="show-notifications-footer">
          <button
            className="show-notifications-btn secondary"
            onClick={onCancel}
            disabled={isAdding}
          >
            {i18n.t('common:cancel')}
          </button>
          <button
            className="show-notifications-btn primary"
            onClick={handleConfirm}
            disabled={isAdding || (!configureOnly && upcomingCount === 0) || !channel}
          >
            {isAdding ? (
              <>
                <span className="show-notifications-spinner" />
                {t('adding')}
              </>
            ) : configureOnly ? (
              t('enableAutoAdd', { count: upcomingCount })
            ) : (
              t('addEpisodesToWatchlist', { count: upcomingCount })
            )}
          </button>
        </div>
      </DialogSurface>
    </div>,
    document.body
  );
}
