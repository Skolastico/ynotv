import { useLayoutEffect, useRef } from 'react';
import './SidebarBackdrop.css';

interface SidebarBackdropProps {
  controls: string;
  onDismiss: () => void;
}

/** Only mounted while a normally docked sidebar is floating above its page. */
export function SidebarBackdrop({ controls, onDismiss }: SidebarBackdropProps) {
  const close = useRef(onDismiss);
  close.current = onDismiss;

  useLayoutEffect(() => {
    const sidebar = document.getElementById(controls);
    if (!sidebar) return;
    const origin = sidebar.parentElement;
    const dismiss = () => {
      close.current();
      requestAnimationFrame(() => {
        if (document.activeElement === document.body && origin?.isConnected) {
          origin.querySelector<HTMLButtonElement>(`[aria-controls="${controls}"]`)?.focus({ preventScroll: true });
        }
      });
    };
    const handleKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented || event.isComposing) return;
      const target = event.target;
      if (target instanceof Element && target.closest('[role="dialog"], [role="menu"], .title-bar')) return;
      if (target instanceof HTMLInputElement && target.value && sidebar.contains(target)) return;
      event.stopPropagation();
      event.preventDefault();
      dismiss();
    };
    const closeOnFocusOutside = (event: FocusEvent) => {
      const target = event.target;
      if (target instanceof Element && !sidebar.contains(target) &&
          !target.closest('[role="dialog"], [role="menu"], .context-menu')) close.current();
    };

    // The trigger is replaced by the drawer. Start Tab on a visible control.
    sidebar.querySelector<HTMLButtonElement>('button:not(:disabled)')?.focus({ preventScroll: true });
    document.addEventListener('keydown', handleKey, true);
    document.addEventListener('focusin', closeOnFocusOutside);
    return () => {
      document.removeEventListener('keydown', handleKey, true);
      document.removeEventListener('focusin', closeOnFocusOutside);
    };
  }, [controls]);

  return <div className="sidebar-backdrop" aria-hidden="true" onClick={onDismiss} />;
}
