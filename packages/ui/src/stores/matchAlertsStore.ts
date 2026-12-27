import { create } from 'zustand';
import type { SportsEvent } from '@ynotv/core';
import {
  compareGame, due, expires, fetchFollowed, followGame, gameKey,
  type FollowedGame, type GameNotice,
} from '../services/sports/matchAlerts';

const STORAGE = 'ynotv.followed-games.v1';
export function readGames(): FollowedGame[] {
  try {
    const data: unknown = JSON.parse(localStorage.getItem(STORAGE) || '[]');
    if (!Array.isArray(data)) return [];
    return data.filter(g => g && typeof g.id === 'string' && typeof g.title === 'string'
      && typeof g.league === 'string' && typeof g.live === 'boolean'
      && Number.isFinite(g.start) && expires(g) > Date.now());
  } catch { return []; }
}

function save(games: FollowedGame[]) {
  try {
    if (games.length) localStorage.setItem(STORAGE, JSON.stringify(games));
    else localStorage.removeItem(STORAGE);
  } catch { /* Continue in memory if the webview store is unavailable. */ }
}

interface MatchAlerts {
  games: FollowedGame[];
  notices: GameNotice[];
  toggle: (event: SportsEvent) => void;
  remove: (key: string) => void;
  dismiss: () => void;
}

export const useMatchAlerts = create<MatchAlerts>((set, get) => ({
  games: readGames(),
  notices: [],
  toggle(event) {
    const game = followGame(event);
    const key = gameKey(game);
    if (get().games.some(g => gameKey(g) === key)) return get().remove(key);
    if (!['live', 'scheduled'].includes(event.status) || !(expires(game) > Date.now())) return;
    const games = [...get().games, game];
    save(games);
    set({ games });
  },
  remove(key) {
    const games = get().games.filter(g => gameKey(g) !== key);
    save(games);
    set({ games, notices: get().notices.filter(n => n.key !== key) });
  },
  dismiss: () => set(s => ({ notices: s.notices.slice(1) })),
}));

// One scheduler for the main window, independent of the Sports tab and player.
// An in-flight result only applies to the exact subscription that requested it.
export function monitorGames() {
  let timer: ReturnType<typeof setTimeout>;
  let running = false;
  let stopped = false;
  let changed = false;
  const store = useMatchAlerts;
  function schedule(delay = 0) {
    clearTimeout(timer);
    const { games } = store.getState();
    if (stopped || !games.length) return;
    if (running) { changed = true; return; }
    const next = Math.min(...games.map(due)) - Date.now();
    timer = setTimeout(check, Math.min(86_400_000, Math.max(delay, next)));
  }
  async function check() {
    running = true;
    changed = false;
    const snapshot = store.getState().games;
    try {
      const events = await fetchFollowed(snapshot, Date.now());
      if (stopped) return;
      const state = store.getState();
      const games: FollowedGame[] = [];
      let notices = state.notices;
      let dirty = false;
      for (const old of state.games) {
        if (expires(old) <= Date.now()) { dirty = true; continue; }
        const event = events.get(gameKey(old));
        if (!event || !snapshot.includes(old)) { games.push(old); continue; }
        const { game, notice } = compareGame(old, event);
        if (!game || JSON.stringify(old) !== JSON.stringify(game)) dirty = true;
        if (game) games.push(game);
        if (notice) notices = [...notices.filter(item => item.key !== notice.key), notice];
      }
      if (dirty || notices !== state.notices) {
        save(games);
        store.setState({ games, notices });
      }
    } catch { /* Keep the last confirmed state and retry after a transient failure. */ }
    finally {
      running = false;
      schedule(changed ? 0 : 15_000);
    }
  }
  const unsubscribe = store.subscribe((state, before) => {
    if (state.games !== before.games && (!running || state.games.length > before.games.length)) schedule();
  });
  schedule();
  return () => { stopped = true; clearTimeout(timer); unsubscribe(); };
}
