import { useLayoutEffect, useRef, type CSSProperties, type ReactNode } from 'react';

interface DialogSurfaceProps {
  className: string;
  style?: CSSProperties;
  label: string;
  descriptionId?: string;
  children: ReactNode;
  onDismiss: () => void;
}

const tabStops = 'button, a[href], input, select, textarea, [tabindex], [contenteditable="true"]';

/** Keep keyboard navigation inside the current panel without changing its layout or stacking. */
export function DialogSurface({ className, style, label, descriptionId, children, onDismiss }: DialogSurfaceProps) {
  const panel = useRef<HTMLDivElement>(null);
  // Capture before a child with autoFocus moves focus into the panel.
  const opener = useRef(document.activeElement);
  const lastFocus = useRef<HTMLElement | null>(null);

  useLayoutEffect(() => {
    const current = panel.current!;
    const previous = opener.current;
    if (!current.contains(document.activeElement)) {
      // StrictMode can run cleanup and setup again after React's autoFocus.
      const target = current.contains(lastFocus.current)
        ? lastFocus.current
        : current.querySelector<HTMLElement>('[data-dialog-initial-focus]:not(:disabled)');
      (target ?? current).focus({ preventScroll: true });
      if (!current.contains(document.activeElement)) current.focus({ preventScroll: true });
    }
    return () => {
      if (previous instanceof HTMLElement && previous.isConnected && current.contains(document.activeElement)) {
        lastFocus.current = document.activeElement as HTMLElement;
        previous.focus({ preventScroll: true });
      }
    };
  }, []);

  return (
    <div className={className} style={style} ref={panel} tabIndex={-1}
      role="dialog" aria-modal="true" aria-label={label} aria-describedby={descriptionId}
      onKeyDown={(event) => {
        const node = event.currentTarget;
        // React events can bubble through nested portals outside this panel.
        if (event.defaultPrevented || event.nativeEvent.isComposing || !node.contains(event.target as Node)) return;
        if (event.key === 'Escape') {
          event.preventDefault();
          event.stopPropagation();
          onDismiss();
          return;
        }
        if (event.key !== 'Tab') return;
        const stops = Array.from(node.querySelectorAll<HTMLElement>(tabStops)).filter(el =>
          el.tabIndex >= 0 && !el.matches(':disabled') && !el.closest('[inert]') &&
          el.getClientRects().length && getComputedStyle(el).visibility !== 'hidden');
        const first = stops[0] ?? node;
        const last = stops[stops.length - 1] ?? node;
        if (event.target === node || event.target === (event.shiftKey ? first : last)) {
          event.preventDefault();
          (event.shiftKey ? last : first).focus();
        }
      }}
    >
      {children}
    </div>
  );
}
