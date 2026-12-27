import { useSyncExternalStore } from 'react';

/** Use layout pixels, including the scale configured in Settings. The settings
 * applier dispatches resize when the scale changes without a window resize. */
export function isCompactWindow() {
  const scale = parseFloat(document.documentElement.style.getPropertyValue('--app-zoom')) || 1;
  return window.innerWidth / scale < 850;
}

function subscribe(notify: () => void) {
  window.addEventListener('resize', notify);
  return () => window.removeEventListener('resize', notify);
}

export function useCompactWindow() {
  return useSyncExternalStore(subscribe, isCompactWindow);
}
