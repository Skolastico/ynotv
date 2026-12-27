import { invoke } from '@tauri-apps/api/core';
import { DialogSurface } from './common/DialogSurface';
import { useState, useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { translateNativeError } from '../i18n';
import './TVMazeSearchModal.css';

interface ShowResult {
  score: number;
  show: {
    id: number;
    name: string;
    status?: string;
    network?: { name: string };
    image?: { medium?: string };
    summary?: string;
  };
}

interface Props {
  programTitle: string;
  channelName?: string;
  channelId?: string;
  onClose: () => void;
}

export function TVMazeSearchModal({ programTitle, channelName, channelId, onClose }: Props) {
  const { t, i18n } = useTranslation('tvShows');
  const [query, setQuery] = useState(programTitle);
  const [results, setResults] = useState<ShowResult[]>([]);
  const [loading, setLoading] = useState(false);
  const [adding, setAdding] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);

  const searchRequest = useRef(0);
  const [submitted, setSubmitted] = useState(false);

  useEffect(() => {
    setQuery(programTitle);
    void handleSearch(programTitle);
    return () => { ++searchRequest.current; };
  }, [programTitle]);

  async function handleSearch(value: string) {
    const request = ++searchRequest.current;
    const term = value.trim();
    setResults([]);
    setError(null);
    setSubmitted(Boolean(term));
    setLoading(Boolean(term));
    if (!term) return;
    try {
      const res = await invoke<ShowResult[]>('search_tvmaze', { query: term });
      if (request === searchRequest.current) setResults(res.slice(0, 6));
    } catch (e) {
      if (request === searchRequest.current) setError(translateNativeError(String(e)) || t('searchFailed'));
    } finally {
      if (request === searchRequest.current) setLoading(false);
    }
  }

  async function handleAdd(show: ShowResult['show']) {
    if (adding !== null) return;
    setError(null);
    setAdding(show.id);
    try {
      await invoke('add_tv_favorite', {
        tvmazeId: show.id,
        showName: show.name,
        showImage: show.image?.medium ?? null,
        channelName: channelName ?? null,
        channelId: channelId ?? null,
        status: show.status ?? null,
      });
      onClose();
    } catch (e: any) {
      console.error('[TVMaze] Add failed:', e);
      setError(translateNativeError(e?.toString()) || t('failedToAddShort'));
    } finally {
      setAdding(null);
    }
  }

  return createPortal(
    <div className="tvmaze-overlay" onMouseDown={e => e.stopPropagation()} onClick={e => { if (e.target === e.currentTarget) onClose(); }}>
      <DialogSurface className="tvmaze-modal" label={t('trackShow')} onDismiss={onClose}>
        <div className="tvmaze-header">
          <h2>{t('trackShow')}</h2>
          <button className="tvmaze-close" aria-label={i18n.t('common:close')} onClick={onClose}>✕</button>
        </div>
        <form className="tvmaze-search-row" onSubmit={e => {
          e.preventDefault();
          if (!loading && adding === null) void handleSearch(query);
        }}>
          <input
            className="tvmaze-input"
            aria-label={t('search')}
            value={query}
            readOnly={adding !== null}
            onChange={e => {
              ++searchRequest.current;
              setQuery(e.target.value);
              setLoading(false);
              setResults([]);
              setError(null);
              setSubmitted(false);
            }}
            autoFocus
          />
          <button type="submit" className="tvmaze-search-btn" disabled={!query.trim() || loading || adding !== null}>
            {loading ? i18n.t('common:loading') : t('search')}
          </button>
        </form>
        {error && <div role="alert" className="tvmaze-error">{error}</div>}
        {results.length > 0 && <div className="tvmaze-hint">{t('clickToTrack')}</div>}
        <div className="tvmaze-results" aria-live="polite" aria-busy={loading}>
          {results.map(r => (
            <button type="button"
              key={r.show.id}
              className={`tvmaze-result ${adding === r.show.id ? 'adding' : ''}`}
              aria-disabled={adding !== null}
              onClick={() => handleAdd(r.show)}
            >
              {r.show.image?.medium
                ? <img src={r.show.image.medium} alt="" className="tvmaze-thumb" />
                : <span aria-hidden="true" className="tvmaze-thumb-placeholder">📺</span>
              }
              <span className="tvmaze-result-info">
                <strong>{r.show.name}</strong>
                <span>{[r.show.network?.name, r.show.status].filter(Boolean).join(' · ')}</span>
              </span>
              <span className="tvmaze-add-label">
                {adding === r.show.id ? t('adding') : `+ ${t('track')}`}
              </span>
            </button>
          ))}
          {!loading && !error && submitted && results.length === 0 && <div className="tvmaze-empty">{t('noResults')}</div>}
        </div>
      </DialogSurface>
    </div>,
    document.body
  );
}
