import { useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react';

interface Props<T extends string> {
  label: string;
  active: T;
  items: { id: T; label: string }[];
  onChange: (id: T) => void;
  panelClassName?: string;
  children: ReactNode;
}

/** Use the actual translated button widths, including Windows font and app scaling. */
export function SettingsSubTabs<T extends string>({
  label, active, items, onChange, children, panelClassName = 'settings-tab-content',
}: Props<T>) {
  const id = useId();
  const row = useRef<HTMLDivElement>(null);
  const picker = useRef<HTMLSelectElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const restoreFocus = useRef(false);
  const [compact, setCompact] = useState(false);
  const activeLabel = items.find(item => item.id === active)?.label;

  useLayoutEffect(() => {
    const tabs = row.current!;
    const measure = () => {
      const needsPicker = tabs.scrollWidth > tabs.clientWidth;
      if (needsPicker === compact) return;
      restoreFocus.current = tabs.contains(document.activeElement) || document.activeElement === picker.current;
      setCompact(needsPicker);
    };
    const observer = new ResizeObserver(measure);
    observer.observe(tabs);
    for (const tab of Array.from(tabs.children)) observer.observe(tab);
    measure();
    return () => observer.disconnect();
  }, [compact, items.length]);

  useLayoutEffect(() => {
    if (!restoreFocus.current) return;
    restoreFocus.current = false;
    (compact ? picker.current : row.current?.querySelector<HTMLButtonElement>('.active'))?.focus();
  }, [compact]);

  useLayoutEffect(() => {
    panel.current!.scrollTop = 0;
  }, [active]);

  return (
    <>
      <div className="settings-subtabs">
        <div className="settings-tabs" ref={row} role="tablist" aria-label={label}
          aria-hidden={compact} inert={compact} onKeyDown={event => {
            const index = items.findIndex(item => item.id === active);
            let next: number;
            switch (event.key) {
              case 'ArrowLeft': next = (index + items.length - 1) % items.length; break;
              case 'ArrowRight': next = (index + 1) % items.length; break;
              case 'Home': next = 0; break;
              case 'End': next = items.length - 1; break;
              default: return;
            }
            event.preventDefault();
            event.stopPropagation();
            onChange(items[next].id);
            (row.current!.children[next] as HTMLButtonElement).focus();
          }}>
          {items.map(item => (
            <button type="button" key={item.id} id={id + item.id} role="tab"
              aria-selected={item.id === active} aria-controls={id}
              tabIndex={!compact && item.id === active ? 0 : -1}
              className={item.id === active ? 'settings-tab active' : 'settings-tab'}
              onClick={() => onChange(item.id)}>
              {item.label}
            </button>
          ))}
        </div>
        {compact && (
          <select ref={picker} className="settings-subtab-select" aria-label={label} title={activeLabel}
            aria-controls={id} value={active} onChange={event => onChange(event.target.value as T)}>
            {items.map(item => <option key={item.id} value={item.id}>{item.label}</option>)}
          </select>
        )}
      </div>
      <div className={panelClassName} id={id} role="tabpanel" ref={panel}
        aria-label={compact ? activeLabel : undefined}
        aria-labelledby={compact ? undefined : id + active}>
        {children}
      </div>
    </>
  );
}
