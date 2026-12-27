import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useToolbarDisclosure } from '../hooks/useToolbarDisclosure';
import { useTranslation } from 'react-i18next';

/** The same set of destinations is used inline and in the compact disclosure. */
export function TitleBarNav({ children }: { children: ReactNode }) {
  const { t } = useTranslation('settings');
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const disclosure = useToolbarDisclosure<HTMLElement>(open, setOpen);

  useEffect(() => {
    if (!open) return;
    const button = trigger.current!;
    const observer = new ResizeObserver(() => {
      if (!button.offsetWidth) setOpen(false);
    });
    observer.observe(button);
    return () => observer.disconnect();
  }, [open]);

  const label = t('tabs.navigation');
  return (
    <nav {...disclosure} className="title-bar-nav" aria-label={label}>
      <button ref={trigger} type="button" className="title-nav-toggle"
        aria-label={label} title={label} aria-expanded={open} aria-controls="title-destinations"
        onClick={() => setOpen(value => !value)}
      >
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor"
          strokeWidth="2" strokeLinecap="round" aria-hidden="true">
          <path d="M4 5h16M4 12h16M4 19h16" />
        </svg>
      </button>
      <div id="title-destinations" className="title-bar-segmented"
        onClick={(event) => {
          if (open && (event.target as Element).closest('button')) {
            setOpen(false);
            trigger.current?.focus();
          }
        }}
      >
        {children}
      </div>
    </nav>
  );
}
