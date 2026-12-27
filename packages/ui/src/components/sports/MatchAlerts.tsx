import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import type { SportsEvent } from '@ynotv/core';
import { monitorGames, useMatchAlerts } from '../../stores/matchAlertsStore';
import { gameKey, type NoticeTeam } from '../../services/sports/matchAlerts';
import './styles/MatchAlerts.css';

function Bell({ active }: { active: boolean }) {
  return (
    <svg viewBox="0 0 24 24" width="17" height="17" stroke="currentColor"
      fill="none" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M6 9a6 6 0 0 1 12 0c0 5 2 6 2 8H4c0-2 2-3 2-8Z" fill={active ? 'currentColor' : 'none'} />
      <path d="M10 20a2.5 2.5 0 0 0 4 0" />
      {active && <path d="M2 9a10 10 0 0 1 2-6m18 6a10 10 0 0 0-2-6" />}
    </svg>
  );
}

export function MatchBell({ event }: { event: SportsEvent }) {
  const { t } = useTranslation('sports');
  const key = event.league.id + '/' + event.id;
  const active = useMatchAlerts(s => s.games.some(g => gameKey(g) === key));
  if (!active && (!['live', 'scheduled'].includes(event.status) ||
    !(event.startTime.getTime() + 86_400_000 > Date.now()))) return null;
  const label = t(active ? 'alerts.unfollow' : 'alerts.follow');
  return (
    <button type="button" className="match-bell" title={label} aria-pressed={active}
      aria-label={label + ' · ' + event.title}
      onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') e.stopPropagation(); }}
      onClick={e => { e.stopPropagation(); useMatchAlerts.getState().toggle(event); }}>
      <Bell active={active} />
    </button>
  );
}

export function FollowedGames() {
  const { t } = useTranslation('sports');
  const games = useMatchAlerts(s => s.games);
  if (!games.length) return null;
  return (
    <div className="match-following" role="group" aria-label={t('alerts.following')}>
      <strong>{t('alerts.following')}</strong>
      {games.map(game => (
        <button type="button" key={gameKey(game)} title={t('alerts.unfollow') + ' · ' + game.title}
          aria-label={t('alerts.unfollow') + ' · ' + game.title}
          onClick={() => useMatchAlerts.getState().remove(gameKey(game))}>
          <Bell active /><span>{game.title}</span><span aria-hidden="true">×</span>
        </button>
      ))}
    </div>
  );
}

function Crest({ team }: { team: NoticeTeam }) {
  const [failed, setFailed] = useState<string>();
  const url = team.logo;
  const initials = team.name.trim().split(/\s+/).slice(0, 2).map(word => Array.from(word)[0]).join('');
  return (
    <span className="match-crest" aria-hidden="true">
      {url && failed !== url && /^https:\/\/(?:[a-z0-9-]+\.)*espncdn\.com\//i.test(url)
        ? <img src={url} alt="" decoding="async" referrerPolicy="no-referrer" onError={() => setFailed(url)} />
        : initials.toUpperCase()}
    </span>
  );
}

export function MatchAlertLayer() {
  const { t } = useTranslation('sports');
  const item = useMatchAlerts(s => s.notices[0]);
  const match = item?.matchup;
  const dismiss = useMatchAlerts(s => s.dismiss);
  useEffect(monitorGames, []);
  useEffect(() => {
    if (!item) return;
    const timer = setTimeout(dismiss, 6000);
    return () => clearTimeout(timer);
  }, [item, dismiss]);
  return createPortal(
    <div className="match-notices" role="status" aria-live="polite" aria-atomic="true">
      {item && <div className="match-notice">
        <div className="match-notice-body">
          <div className="match-notice-meta">
            <Bell active />
            <strong>{t(`alerts.${item.kind}` as const, { period: item.period })}{item.scorer && ' · ' + item.scorer}</strong>
            <span>{item.league}</span>{item.clock && <span>{item.clock}</span>}
          </div>
          {match ? <div className="match-notice-result" dir="ltr">
            <Crest team={match.away} />
            <bdi title={match.away.name}>{match.away.shortName || match.away.name}</bdi>
            <strong>{match.score || 'vs'}</strong>
            <bdi title={match.home.name}>{match.home.shortName || match.home.name}</bdi>
            <Crest team={match.home} />
          </div> : <div className="match-notice-title" dir="auto">{item.title}</div>}
        </div>
        <button type="button" aria-label={t('close')} onClick={dismiss}>×</button>
      </div>}
    </div>, document.body,
  );
}
