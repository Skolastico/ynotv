import type { SportsEvent } from '@ynotv/core';

export interface FollowedGame {
  league: string;
  id: string;
  start: number;
  title: string;
  live: boolean;
  home?: number;
  away?: number;
  period?: number;
  phase?: string;
}

export type AlertKind = 'started' | 'goal' | 'points' | 'correction' | 'period' | 'break'
  | 'resumed' | 'finished' | 'postponed' | 'cancelled';
export interface GameNotice {
  key: string;
  kind: AlertKind;
  title: string;
  league: string;
  scorer?: string;
  period?: number;
  clock?: string;
  matchup?: {
    away: NoticeTeam;
    home: NoticeTeam;
    score?: string;
  };
}

export type NoticeTeam = Pick<SportsEvent['homeTeam'], 'name' | 'shortName' | 'logo'>;

export const gameKey = (game: Pick<FollowedGame, 'league' | 'id'>) => game.league + '/' + game.id;
export const expires = (game: FollowedGame) => game.start + 24 * 60 * 60_000;
export const due = (game: FollowedGame) => game.live ? 0 : game.start - 60_000;
const valid = (n?: number): n is number => n !== undefined && Number.isSafeInteger(n) && n >= 0;

export function followGame(event: SportsEvent): FollowedGame {
  const live = event.status === 'live';
  return {
    id: event.id, league: event.league.id, start: event.startTime.getTime(),
    title: event.title || event.awayTeam.name + ' vs ' + event.homeTeam.name,
    live, home: live ? event.homeScore : 0, away: live ? event.awayScore : 0,
    period: Number(event.period) || undefined, phase: event.alertPhase,
  };
}

// A snapshot, not a play-by-play feed. Combine simultaneous changes and never
// turn a missing score, an initial live score or a VAR correction into a goal.
export function compareGame(prev: FollowedGame, event: SportsEvent): {
  game?: FollowedGame; notice?: GameNotice;
} {
  const game = followGame(event);
  const terminal = event.status === 'finished' || event.status === 'cancelled' || event.status === 'postponed';
  if (gameKey(prev) !== gameKey(game) || !Number.isFinite(game.start) ||
      (prev.live && event.status === 'scheduled')) return { game: prev };
  const full = valid(event.homeScore) && valid(event.awayScore);
  const known = valid(prev.home) && valid(prev.away);
  const scored = full && known && (event.homeScore !== prev.home || event.awayScore !== prev.away);
  const name = (side: SportsEvent['homeTeam']) => side.shortName || side.name;
  const notice = (kind: AlertKind): GameNotice => ({
    key: gameKey(prev), kind, league: event.league.name,
    title: full ? name(event.awayTeam) + '  ' + event.awayScore + ' – ' + event.homeScore + '  ' + name(event.homeTeam) : game.title,
    matchup: event.homeTeam.name && event.awayTeam.name && event.homeTeam.id !== event.awayTeam.id ? {
      away: event.awayTeam, home: event.homeTeam,
      score: full ? event.awayScore + ' – ' + event.homeScore : undefined,
    } : undefined,
    period: game.period, clock: game.live ? event.timeElapsed : undefined,
  });
  if (terminal) return { notice: notice(event.status as AlertKind) };
  if (!game.live) return { game };
  if (!full) { game.home = prev.live ? prev.home : undefined; game.away = prev.live ? prev.away : undefined; }
  if (!game.period) game.period = prev.period;
  if (scored) {
    const correction = event.homeScore! < prev.home! || event.awayScore! < prev.away!;
    const goal = ['soccer', 'hockey'].includes(event.league.sport);
    const update = notice(correction ? 'correction' : goal ? 'goal' : 'points');
    const h = event.homeScore! - prev.home!;
    const a = event.awayScore! - prev.away!;
    if (!correction && (!h || !a)) {
      update.scorer = name(h ? event.homeTeam : event.awayTeam) + (goal && h + a === 1 ? '' : ' +' + (h + a));
    }
    return { game, notice: update };
  }
  if (!prev.live) return { game, notice: notice('started') };
  if (game.phase === 'break' && prev.phase !== 'break') return { game, notice: notice('break') };
  if (prev.phase === 'break' && game.phase === 'play') return { game, notice: notice('resumed') };
  if (game.period && prev.period && game.period > prev.period) return { game, notice: notice('period') };
  return { game };
}

// The provider lists late games under the Eastern date even after UTC midnight.
// Its scoreboard rejects ranges for some leagues, so request one day.
let eastern: Intl.DateTimeFormat | undefined;
export function scoreboardDate(start: number) {
  eastern ??= new Intl.DateTimeFormat('sv-SE', {
    year: 'numeric', month: '2-digit', day: '2-digit', timeZone: 'America/New_York',
  });
  return eastern.format(start).replace(/-/g, '');
}

export async function fetchFollowed(games: FollowedGame[], now: number): Promise<Map<string, SportsEvent>> {
  const groups = new Map<string, Set<string>>();
  const result = new Map<string, SportsEvent>();
  for (const game of games) {
    if (due(game) > now || expires(game) <= now) continue;
    const group = game.league + '/' + scoreboardDate(game.start);
    if (!groups.has(group)) groups.set(group, new Set());
    groups.get(group)!.add(game.id);
  }
  if (!groups.size) return result;
  const [{ SPORT_CONFIG }, { fetchJson, buildScoreboardUrl }, { mapESPNEvent }] = await Promise.all([
    import('./config'), import('./client'), import('./mappers'),
  ]);
  const queue = [...groups];
  async function worker() {
    while (queue.length) {
      const [group, ids] = queue.shift()!;
      const [league, dates] = group.split('/');
      const config = SPORT_CONFIG[league];
      if (!config?.league) continue;
      const url = buildScoreboardUrl(config.sport, config.league) + '?dates=' + dates;
      const page = await fetchJson<{ events: import('./types').ESPNEvent[] }>(url, {
        ttlMs: 0, suppressWarns: true, timeoutMs: 10_000,
      });
      if (!Array.isArray(page?.events)) continue;
      for (const raw of page.events) {
        if (!ids.has(raw?.id) || !raw.status?.type?.state) continue;
        try {
          const event = mapESPNEvent(raw, league);
          result.set(league + '/' + event.id, event);
        } catch { /* An incomplete game should not suppress updates for other games. */ }
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(3, groups.size) }, worker));
  return result;
}
