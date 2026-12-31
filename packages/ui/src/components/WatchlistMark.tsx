import { createContext, useContext, useMemo, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import type { WatchlistItem } from '../db';

const Marks = createContext<ReadonlySet<string>>(new Set());

export function WatchlistMarks({ items, children }: { items: WatchlistItem[]; children: ReactNode }) {
  const values = useMemo(() => new Set(items.map(item => item.channel_id + '/' + item.program_id)), [items]);
  return <Marks.Provider value={values}>{children}</Marks.Provider>;
}

export function WatchlistMark({ channelId, programId }: { channelId: string; programId: string }) {
  const marks = useContext(Marks);
  const { t } = useTranslation('common');
  if (!marks.has(channelId + '/' + programId)) return null;
  return (
    <svg className="epg-watchlist-mark" width="12" height="14" viewBox="0 0 12 14" role="img"
      aria-label={t('watchlist')} fill="currentColor">
      <title>{t('watchlist')}</title>
      <path d="M1 2a1 1 0 0 1 1-1h8a1 1 0 0 1 1 1v11l-5-3-5 3Z" />
    </svg>
  );
}
