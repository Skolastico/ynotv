import { useLayoutEffect, useRef, useState, type PointerEvent } from 'react';

type BarEvent = PointerEvent<HTMLDivElement>;

function ratio(event: BarEvent): number {
  const box = event.currentTarget.getBoundingClientRect();
  return Math.max(0, Math.min(1, (event.clientX - box.left) / Math.max(1, box.width)));
}

// A pointer release also generates a click. Commit only on release, including
// when a drag ends outside the bar, and never seek on a cancelled gesture.
export function useSeekBar(onSeek: ((fraction: number) => void) | undefined) {
  const [hover, setHover] = useState<number | null>(null);
  const [dragging, setDragging] = useState(false);
  const captured = useRef<number | null>(null);
  const enabled = !!onSeek;

  // The scrubber can disappear in the middle of a drag on a channel change.
  // Its DOM node may be gone before the browser delivers lostpointercapture.
  useLayoutEffect(() => {
    if (enabled) return;
    captured.current = null;
    setDragging(false);
    setHover(null);
  }, [enabled]);

  function cancel(event: BarEvent) {
    if (captured.current !== event.pointerId) return;
    captured.current = null;
    setDragging(false);
    setHover(null);
  }

  return {
    hover,
    dragging,
    handlers: {
      onPointerMove(event: BarEvent) {
        if (onSeek && event.isPrimary && captured.current === null) setHover(ratio(event));
      },
      onPointerLeave() { setHover(null); },
      onPointerDown(event: BarEvent) {
        if (!onSeek || !event.isPrimary || event.button !== 0 || captured.current !== null) return;
        event.preventDefault();
        event.currentTarget.setPointerCapture(event.pointerId);
        captured.current = event.pointerId;
        setDragging(true);
        setHover(null);
      },
      onPointerCancel: cancel,
      onLostPointerCapture: cancel,
      onPointerUp(event: BarEvent) {
        if (captured.current !== event.pointerId) return;
        cancel(event);
        if (event.isPrimary && event.button === 0) onSeek?.(ratio(event));
      },
    },
  };
}
