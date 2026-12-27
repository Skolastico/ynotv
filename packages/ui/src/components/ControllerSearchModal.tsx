import { useLayoutEffect, useRef, useState } from 'react';
import i18n from '../i18n';
import { DialogSurface } from './common/DialogSurface';
import { OnScreenKeyboardModal } from './OnScreenKeyboardModal';
import { applyTvFocus } from '../services/spatialNavigation';
import './ControllerSearchModal.css';

export type SearchScope = 'channels' | 'epg' | 'both';

interface ControllerSearchModalProps {
  isOpen: boolean;
  initialScope: SearchScope;
  /** Shared search history (same store as the titlebar search). */
  history: string[];
  addToHistory: (query: string) => void;
  removeFromHistory: (query: string) => void;
  clearHistory: () => void;
  onSearch: (query: string, scope: SearchScope) => void;
  onClose: () => void;
}

export function ControllerSearchModal({
  isOpen,
  initialScope,
  history,
  addToHistory,
  removeFromHistory,
  clearHistory,
  onSearch,
  onClose,
}: ControllerSearchModalProps) {
  const [query, setQuery] = useState('');
  const [scope, setScope] = useState<SearchScope>(initialScope);
  const [showKeyboard, setShowKeyboard] = useState(false);
  const inputRef = useRef<HTMLButtonElement | null>(null);

  // On open: reset state to the current config and land TV focus on the input
  // box so the very first controller press starts from the search field.
  useLayoutEffect(() => {
    if (!isOpen) return;
    setScope(initialScope);
    setShowKeyboard(false);
    if (inputRef.current) applyTvFocus(inputRef.current);
  }, [isOpen, initialScope]);

  if (!isOpen) return null;

  const scopeLabels = {
    channels: i18n.t('epg:scopeChannels'),
    epg: 'EPG',
    both: i18n.t('epg:scopeBoth'),
  };

  const submitSearch = (rawQuery: string) => {
    const trimmed = rawQuery.trim();
    if (!trimmed) return;
    addToHistory(trimmed);
    onSearch(trimmed, scope);
  };

  return (
    <div className="controller-search-overlay" onClick={(event) => {
      if (event.target === event.currentTarget) onClose();
    }}>
      <DialogSurface className="controller-search-modal" label={i18n.t('epg:search')} onDismiss={onClose}>
        <div className="controller-search-header">
          <h3>{i18n.t('epg:search')}</h3>
          <button
            type="button"
            className="modal-close controller-search-close"
            onClick={onClose}
            title={i18n.t('common:close')}
            aria-label={i18n.t('common:close')}
          >
            ✕
          </button>
        </div>

        {/* Search query box — selecting it opens the on-screen keyboard */}
        <button
          ref={inputRef}
          data-dialog-initial-focus
          aria-haspopup="dialog"
          aria-expanded={showKeyboard}
          type="button"
          className={`controller-search-input${query ? ' has-value' : ''}`}
          onClick={() => setShowKeyboard(true)}
        >
          {query || i18n.t('common:searchPlaceholder')}
        </button>

        {/* Search scope */}
        <div className="controller-search-scope" role="group" aria-label={i18n.t('epg:searchIn')}>
          <span className="controller-search-scope-label">{i18n.t('epg:searchIn')}</span>
          <div className="controller-search-scope-btns">
            {(['channels', 'epg', 'both'] as SearchScope[]).map((s) => (
              <button
                key={s}
                aria-pressed={scope === s}
                type="button"
                className={`controller-search-scope-btn${scope === s ? ' active' : ''}`}
                onClick={() => setScope(s)}
              >
                {scopeLabels[s]}
              </button>
            ))}
          </div>
        </div>

        <button
          type="button"
          className="controller-search-submit"
          onClick={() => submitSearch(query)}
        >
          {i18n.t('epg:search')}
        </button>

        {/* Past searches */}
        {history.length > 0 && (
          <div className="controller-search-history">
            <div className="controller-search-history-header">
              <span>{i18n.t('vod:recent')}</span>
              <button
                type="button"
                className="controller-search-history-clear"
                onClick={() => {
                  inputRef.current?.focus();
                  clearHistory();
                }}
              >
                {i18n.t('common:clearAll')}
              </button>
            </div>
            <div className="controller-search-history-list">
              {history.map((item) => (
                <div className="controller-search-history-row" key={item}>
                  <button
                    type="button"
                    className="controller-search-history-item"
                    onClick={() => submitSearch(item)}
                  >
                    <svg
                      className="controller-search-history-icon"
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="2"
                    >
                      <circle cx="12" cy="12" r="10" />
                      <polyline points="12 6 12 12 16 14" />
                    </svg>
                    <span className="controller-search-history-text" title={item}>{item}</span>
                  </button>
                  <button
                    type="button"
                    className="controller-search-history-remove"
                    title={i18n.t('common:remove')}
                    aria-label={i18n.t('common:remove') + ' ' + item}
                    onClick={(event) => {
                      const row = event.currentTarget.parentElement;
                      const nextRow = row?.nextElementSibling ?? row?.previousElementSibling;
                      const next = nextRow?.querySelector<HTMLButtonElement>('.controller-search-history-remove') ?? inputRef.current;
                      if (next) {
                        if (document.body.classList.contains('tv-nav-active')) applyTvFocus(next);
                        else next.focus();
                      }
                      removeFromHistory(item);
                    }}
                  >
                    ✕
                  </button>
                </div>
              ))}
            </div>
          </div>
        )}
      </DialogSurface>

      {/* On-screen keyboard (stacked above the modal while open) */}
      {showKeyboard && (
        <OnScreenKeyboardModal
          initialValue={query}
          title={i18n.t('epg:searchTerm')}
          onCommit={(v) => {
            setShowKeyboard(false);
            setQuery(v);
            submitSearch(v);
          }}
          onCancel={() => setShowKeyboard(false)}
        />
      )}
    </div>
  );
}
