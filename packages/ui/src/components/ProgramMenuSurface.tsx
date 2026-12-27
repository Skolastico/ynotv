import { useEffect, useLayoutEffect, useRef, type KeyboardEvent, type ReactNode } from 'react';
import { DialogSurface } from './common/DialogSurface';
import './ProgramContextMenu.css';

interface ProgramMenuSurfaceProps {
  position: { x: number; y: number };
  label: string;
  className?: string;
  onClose: () => void;
  view?: string;
  minWidth?: number;
  hidden?: boolean;
  nestedDialog?: boolean;
  children: ReactNode;
}

/** Contextual actions in the live guide can expand into a search or recording form. */
export function ProgramMenuSurface({
  position: { x, y }, label, className = 'program-context-menu', onClose, view, minWidth, hidden, nestedDialog, children,
}: ProgramMenuSurfaceProps) {
  const anchor = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    const node = anchor.current;
    if (!node || hidden) return;
    const place = () => {
      const top = y > window.innerHeight / 2 ? y - node.offsetHeight : y;
      node.style.left = Math.max(10, Math.min(x, window.innerWidth - node.offsetWidth - 10)) + 'px';
      node.style.top = Math.max(10, Math.min(top, window.innerHeight - node.offsetHeight - 10)) + 'px';
    };
    place();
    const observer = new ResizeObserver(place);
    observer.observe(node);
    window.addEventListener('resize', place);
    return () => {
      observer.disconnect();
      window.removeEventListener('resize', place);
    };
  }, [x, y, hidden]);

  useLayoutEffect(() => {
    if (hidden || nestedDialog) return;
    const panel = anchor.current?.querySelector<HTMLElement>('[role="dialog"]');
    if (!panel) return;
    panel.scrollTop = 0;
    if (!panel.contains(document.activeElement)) panel.focus({ preventScroll: true });
  }, [view, hidden, nestedDialog]);

  useEffect(() => {
    if (hidden || nestedDialog) return;
    const dismissOutside = (event: PointerEvent) => {
      const target = event.target;
      if (!(target instanceof Element) || anchor.current?.contains(target)) return;
      if (!target.closest('.modal-overlay, .modal-container, [role="dialog"]')) onClose();
    };
    document.addEventListener('pointerdown', dismissOutside);
    return () => document.removeEventListener('pointerdown', dismissOutside);
  }, [hidden, nestedDialog, onClose]);

  function navigate(event: KeyboardEvent<HTMLDivElement>) {
    if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey ||
        !(event.target instanceof HTMLElement) || !event.currentTarget.contains(event.target) ||
        event.target.closest('input, select, textarea')) return;
    if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return;
    const buttons = Array.from(event.currentTarget.querySelectorAll('button:not(:disabled)'))
      .filter((button): button is HTMLButtonElement => button instanceof HTMLButtonElement && !!button.getClientRects().length);
    if (!buttons.length) return;
    event.preventDefault();
    event.stopPropagation();
    const index = buttons.findIndex(button => button === event.target);
    if (event.key === 'Home') buttons[0].focus();
    else if (event.key === 'End') buttons[buttons.length - 1].focus();
    else if (event.key === 'ArrowDown') buttons[(index + 1) % buttons.length].focus();
    else buttons[index <= 0 ? buttons.length - 1 : index - 1].focus();
  }

  return (
    <div className="guide-action-anchor" ref={anchor} hidden={hidden} onKeyDown={navigate}>
      <DialogSurface className={className} label={label} onDismiss={onClose} style={{ minWidth }}>
        {children}
      </DialogSurface>
    </div>
  );
}
