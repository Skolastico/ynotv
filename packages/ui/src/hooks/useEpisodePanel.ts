import { useLayoutEffect, useRef } from 'react';

/** The episode button is unmounted while its streams are shown. Return focus to
 * the same episode when the user comes back, also in a scrolled season. */
export function useEpisodePanel(selectedId: string | undefined) {
  const panel = useRef<HTMLDivElement>(null);
  const previous = useRef<string | undefined>(undefined);

  useLayoutEffect(() => {
    const node = panel.current;
    if (!node) return;
    if (selectedId) {
      node.querySelector<HTMLButtonElement>('.stremio-detail-back-to-episodes')?.focus();
    } else if (previous.current) {
      const button = node.querySelector<HTMLButtonElement>(`[data-episode-id="${CSS.escape(previous.current)}"]`);
      (button ?? node.querySelector<HTMLSelectElement>('select'))?.focus();
    }
    previous.current = selectedId;
  }, [selectedId]);

  return panel;
}
