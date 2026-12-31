import { create } from 'zustand';

export type TimerTarget =
  | { kind: 'stop' }
  | { kind: 'channel' | 'movie' | 'episode'; id: string; sourceId: string; name: string };
export type PlaybackAlarm = { target: TimerTarget; at: number };

interface PlaybackTimerState {
  alarm: PlaybackAlarm | null;
  editor: TimerTarget | null;
  open: (target: TimerTarget) => void;
  dismiss: () => void;
  set: (alarm: PlaybackAlarm | null) => void;
  claim: (alarm: PlaybackAlarm, now: number) => boolean;
}

// One timer per running app. A restart must not revive an old command or signed URL.
export const usePlaybackTimer = create<PlaybackTimerState>((set, get) => ({
  alarm: null, editor: null,
  open: editor => set({ editor }),
  dismiss: () => set({ editor: null }),
  set: alarm => set({ alarm, editor: null }),
  claim: (alarm, now) => {
    if (get().alarm !== alarm || alarm.at > now) return false;
    set({ alarm: null });
    return true;
  },
}));

export function timerDeadline(now: number, mode: 'duration' | 'clock', value: string): number | null {
  if (mode === 'duration') {
    const mins = Number(value);
    if (!Number.isInteger(mins) || mins < 1 || mins > 1440) return null;
    return now + mins * 60_000;
  }
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(value)) return null;
  const [hours, minutes] = value.split(':').map(Number);
  const target = new Date(now);
  target.setHours(hours, minutes, 0, 0);
  if (target.getTime() <= now) target.setDate(target.getDate() + 1);
  return target.getTime();
}

export function armTimer(alarm: PlaybackAlarm, run: (target: TimerTarget) => void) {
  let timer: ReturnType<typeof setTimeout>;
  const check = () => {
    clearTimeout(timer);
    const now = Date.now();
    const store = usePlaybackTimer.getState();
    if (store.alarm !== alarm) return;
    if (store.claim(alarm, now)) {
      // A late wake should never unexpectedly start yesterday's program.
      if (alarm.target.kind === 'stop' || now - alarm.at <= 120_000) run(alarm.target);
      return;
    }
    timer = setTimeout(check, Math.min(60_000, Math.max(1, alarm.at - now)));
  };
  check();
  return { check, cancel: () => clearTimeout(timer) };
}
