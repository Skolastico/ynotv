import { useState, useEffect, useCallback, useRef } from 'react';
import { createPortal } from 'react-dom';
import { startWatchlistCountdown } from '../utils/watchlistSchedule';
import { useEpgClockFormat } from '../stores/uiStore';
import { formatTime } from '../utils/dateTime';
import { useTranslation } from 'react-i18next';
import i18n from '../i18n';
import './WatchlistNotification.css';

export interface WatchlistNotificationItem {
  id: number;
  watchlistId: number;
  programTitle: string;
  channelName: string;
  channelId: string;
  sourceId: string;
  startTime: number;
  type: 'reminder' | 'autoswitch';
  deadline: number;
}

interface WatchlistNotificationProps {
  notifications: WatchlistNotificationItem[];
  onSwitch: (notification: WatchlistNotificationItem) => void;
  onDismiss: (id: number) => void;
}

function NotificationItem({
  notification,
  onSwitch,
  onDismiss,
}: {
  notification: WatchlistNotificationItem;
  onSwitch: (n: WatchlistNotificationItem) => void;
  onDismiss: (id: number) => void;
}) {
  useTranslation();
  const settled = useRef(false);
  const remaining = () => Math.max(0, notification.deadline - Date.now());
  const [duration] = useState(remaining);
  const [seconds, setSeconds] = useState(() => Math.ceil(duration / 1000));
  const finish = useCallback((tune: boolean) => {
    if (settled.current) return;
    settled.current = true;
    onDismiss(notification.id);
    if (tune) onSwitch(notification);
  }, [onDismiss, notification, onSwitch]);
  const handleDismiss = () => finish(false);
  const handleSwitch = () => finish(true);
  useEffect(() => {
    const auto = notification.type === 'autoswitch';
    const cancel = startWatchlistCountdown(notification.deadline, () => finish(auto));
    const tick = auto ? setInterval(() => {
      setSeconds(Math.ceil(Math.max(0, notification.deadline - Date.now()) / 1000));
    }, 1000) : undefined;
    return () => { cancel(); clearInterval(tick); };
  }, [finish, notification]);

  const epgClockFormat = useEpgClockFormat();

  const formatEpgTime = (timestamp: number) => {
    return formatTime(new Date(timestamp), { hour: '2-digit', minute: '2-digit', hour12: epgClockFormat !== '24h' });
  };

  const isReminder = notification.type === 'reminder';


  return (
    <div className="watchlist-notification" role="status">
      <div className="watchlist-notification-header">
        <span className="watchlist-notification-icon">{isReminder ? '🔔' : '🔄'}</span>
        <span className="watchlist-notification-title">
          {isReminder ? i18n.t('common:programStarting') : i18n.t('common:autoSwitch') + ' · ' + seconds + ' s'}
        </span>
        <button className="watchlist-notification-close" aria-label={i18n.t('common:dismiss')} onClick={handleDismiss}>
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
            <line x1="18" y1="6" x2="6" y2="18" />
            <line x1="6" y1="6" x2="18" y2="18" />
          </svg>
        </button>
      </div>

      <div className="watchlist-notification-body">
        <div className="watchlist-notification-program">{notification.programTitle}</div>
        <div className="watchlist-notification-channel">{notification.channelName}</div>
        <div className="watchlist-notification-time">{i18n.t('common:startsAt', { time: formatEpgTime(notification.startTime) })}</div>
      </div>

      <div className="watchlist-notification-actions">
        <button className="watchlist-notification-btn switch" onClick={handleSwitch}>
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
            <polygon points="5 3 19 12 5 21 5 3" />
          </svg>
          {i18n.t('common:switchNow')}
        </button>
        <button className="watchlist-notification-btn dismiss" onClick={handleDismiss}>
          {i18n.t('common:dismiss')}
        </button>
      </div>

      <div className="watchlist-notification-progress">
        <div
          className="watchlist-notification-progress-bar"
          style={{ animationDuration: `${duration}ms` }}
        />
      </div>
    </div>
  );
}

export function WatchlistNotificationContainer({
  notifications,
  onSwitch,
  onDismiss,
}: WatchlistNotificationProps) {
  if (notifications.length === 0) return null;

  return createPortal(
    <div className="watchlist-notification-container">
      {notifications.map((notification) => (
        <NotificationItem
          key={notification.id}
          notification={notification}
          onSwitch={onSwitch}
          onDismiss={onDismiss}
        />
      ))}
    </div>,
    document.body
  );
}
