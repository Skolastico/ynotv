import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { DialogSurface } from './common/DialogSurface';
import { armTimer, timerDeadline, usePlaybackTimer, type TimerTarget } from '../stores/playbackTimerStore';
import { useToastStore } from '../stores/toastStore';
import './PlaybackTimer.css';

export function TimerIcon() {
  return (
    <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor"
      strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <circle cx="12" cy="14" r="8" /><path d="M10 2h4M12 6V2M18 8l2-2M12 10v4l3 2" />
    </svg>
  );
}

export function PlaybackTimer({ playing, onFire }: {
  playing: boolean; onFire: (target: TimerTarget) => void;
}) {
  const { t, i18n } = useTranslation(['player', 'common', 'time']);
  const { alarm, editor, open, dismiss, set } = usePlaybackTimer();
  const callback = useRef(onFire);
  callback.current = onFire;
  useEffect(() => {
    if (!alarm) return;
    const timer = armTimer(alarm, target => callback.current(target));
    window.addEventListener('focus', timer.check);
    document.addEventListener('visibilitychange', timer.check);
    return () => {
      timer.cancel();
      window.removeEventListener('focus', timer.check);
      document.removeEventListener('visibilitychange', timer.check);
    };
  }, [alarm]);

  const [mode, setMode] = useState<'duration' | 'clock'>('duration');
  const [duration, setDuration] = useState('30');
  const [clock, setClock] = useState('');
  if (!alarm && !editor && !playing) return null;
  const time = (stamp: number) => {
    const date = new Date(stamp);
    const day = date.toDateString() === new Date().toDateString() ? t('time:today') : t('time:tomorrow');
    return day + ' · ' + date.toLocaleTimeString(i18n.language, { hour: '2-digit', minute: '2-digit' });
  };
  const action = (target: TimerTarget) => target.kind === 'stop' ? t('player:stopPlayback') : target.name;
  const title = t('player:playbackTimer');
  const label = alarm ? action(alarm.target) + ' · ' + time(alarm.at) : title;
  const value = mode === 'duration' ? duration : clock;
  const at = timerDeadline(Date.now(), mode, value);
  return (
    <>
      {(alarm || playing) && (
        <button className={'title-bar-settings-btn playback-timer-button' + (alarm ? ' is-set' : '')}
          title={label} aria-label={label} aria-haspopup="dialog"
          onClick={() => open(alarm?.target ?? { kind: 'stop' })}>
          <TimerIcon />
        </button>
      )}
      {editor && createPortal(
        <div className="playback-timer-backdrop" onClick={event => {
          if (event.target === event.currentTarget) dismiss();
        }}>
          <DialogSurface className="playback-timer-dialog" label={title} onDismiss={dismiss}>
            <form noValidate onSubmit={event => {
              event.preventDefault();
              const deadline = timerDeadline(Date.now(), mode, value);
              if (!deadline) return;
              set({ at: deadline, target: editor });
              useToastStore.getState().addToast(action(editor) + ' · ' + time(deadline), 'success');
            }}>
              <h2><TimerIcon />{title}</h2>
              {alarm && (
                <div className="playback-timer-current">
                  <span>{label}</span>
                  <button type="button" onClick={() => set(null)}>{t('player:cancelTimer')}</button>
                </div>
              )}
              <p>{action(editor)}</p>
              <fieldset>
                <label>
                  <input type="radio" name="timer-method" checked={mode === 'duration'}
                    onChange={() => setMode('duration')} />
                  {t('common:contextMenu.customDuration')}
                </label>
                <div>
                  <input type="number" value={duration} min="1" max="1440" step="1" required={mode === 'duration'}
                    aria-label={t('common:contextMenu.customDuration')}
                    onFocus={() => setMode('duration')} onChange={event => setDuration(event.target.value)} />
                  {t('common:contextMenu.minShort')}
                </div>
                <label>
                  <input type="radio" name="timer-method" checked={mode === 'clock'}
                    onChange={() => setMode('clock')} />
                  {t('player:atTime')}
                </label>
                <input type="time" value={clock} required={mode === 'clock'} aria-label={t('player:atTime')}
                  onFocus={() => setMode('clock')} onChange={event => setClock(event.target.value)} />
              </fieldset>
              <output>{at ? time(at) : '—'}</output>
              <footer>
                <button type="button" onClick={dismiss}>{t('common:cancel')}</button>
                <button type="submit" disabled={!at}>{t('common:contextMenu.schedule')}</button>
              </footer>
            </form>
          </DialogSurface>
        </div>, document.body
      )}
    </>
  );
}
