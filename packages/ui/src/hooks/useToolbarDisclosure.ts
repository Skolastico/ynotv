import { useEffect, useRef, type KeyboardEvent } from 'react';

/** Dismiss by pointer, keyboard focus leaving the group, or Escape. */
export function useToolbarDisclosure<T extends HTMLElement>(open: boolean, setOpen: (open: boolean) => void) {
  const ref = useRef<T>(null);

  useEffect(() => {
    if (!open) return;
    const dismissOutside = (event: Event) => {
      if (!ref.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener('pointerdown', dismissOutside);
    document.addEventListener('focusin', dismissOutside);
    return () => {
      document.removeEventListener('pointerdown', dismissOutside);
      document.removeEventListener('focusin', dismissOutside);
    };
  }, [open, setOpen]);

  const onKeyDown = (event: KeyboardEvent<T>) => {
    if (!open || event.defaultPrevented || event.nativeEvent.isComposing || event.key !== 'Escape') return;
    event.preventDefault();
    event.stopPropagation();
    setOpen(false);
    ref.current?.querySelector<HTMLButtonElement>(':scope > button')?.focus({ preventScroll: true });
  };

  return { ref, onKeyDown };
}
