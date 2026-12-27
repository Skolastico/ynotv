import React, { useState, useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { DialogSurface } from './common/DialogSurface';
import i18n from '../i18n';
import './CreateCustomOptionModal.css';

interface CreateCustomOptionModalProps {
  isOpen: boolean;
  onClose: () => void;
  onCreateGroup: (name: string) => Promise<void>;
  onCreatePlaylist: (name: string) => Promise<void>;
}

export function CreateCustomOptionModal({
  isOpen,
  onClose,
  onCreateGroup,
  onCreatePlaylist,
}: CreateCustomOptionModalProps) {
  const [activeTab, setActiveTab] = useState<'group' | 'playlist'>('group');
  const [name, setName] = useState('');
  const [creating, setCreating] = useState(false);
  const [failed, setFailed] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const overlayRef = useRef<HTMLDivElement>(null);

  // Focus input on mount or tab change
  useEffect(() => {
    if (isOpen) {
      inputRef.current?.focus();
    }
  }, [isOpen, activeTab]);

  // Reset name and tab on open
  useEffect(() => {
    if (isOpen) {
      setName('');
      setActiveTab('group');
      setFailed(false);
    }
  }, [isOpen]);

  if (!isOpen) return null;

  const dismiss = () => { if (!creating) onClose(); };
  const placeholder = activeTab === 'group' ? i18n.t('common:groupNameEllipsis') : i18n.t('common:playlistNameEllipsis');

  const handleCreate = async () => {
    const trimmed = name.trim();
    if (!trimmed || creating) return;
    setCreating(true);
    setFailed(false);
    try {
      await (activeTab === 'group' ? onCreateGroup : onCreatePlaylist)(trimmed);
      onClose();
    } catch {
      setFailed(true);
      inputRef.current?.focus();
    } finally {
      setCreating(false);
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Enter' && !e.nativeEvent.isComposing && !e.repeat) {
      e.preventDefault();
      void handleCreate();
    }
  };

  const handleOverlayClick = (e: React.MouseEvent) => {
    if (e.target === overlayRef.current) {
      dismiss();
    }
  };

  return createPortal(
    <div ref={overlayRef} className="modal-overlay" onClick={handleOverlayClick}>
      <DialogSurface className="modal-container cco-modal" label={i18n.t('common:createCustomOption')} onDismiss={dismiss}>
        
        {/* Header */}
        <div className="modal-header">
          <div className="modal-icon modal-icon-info">
            <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
              <path d="M12 5v14M5 12h14" />
            </svg>
          </div>
          <h3 className="modal-title">{i18n.t('common:createCustomOption')}</h3>
          <button className="modal-close-btn" onClick={dismiss} disabled={creating} aria-label={i18n.t('common:close')}>
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
              <line x1="18" y1="6" x2="6" y2="18" />
              <line x1="6" y1="6" x2="18" y2="18" />
            </svg>
          </button>
        </div>

        {/* Tab Buttons */}
        <div className="cco-tabs">
          <button
            className={`cco-tab-btn ${activeTab === 'group' ? 'active' : ''}`}
            aria-pressed={activeTab === 'group'} disabled={creating}
            onClick={() => setActiveTab('group')}
          >
            {i18n.t('common:customGroupTab')}
          </button>
          <button
            className={`cco-tab-btn ${activeTab === 'playlist' ? 'active' : ''}`}
            aria-pressed={activeTab === 'playlist'} disabled={creating}
            onClick={() => setActiveTab('playlist')}
          >
            {i18n.t('common:customPlaylistTab')}
          </button>
        </div>

        {/* Body */}
        <div className="modal-body cco-body">
          <p className="modal-message cco-desc">
            {activeTab === 'group'
              ? i18n.t('common:customGroupDesc')
              : i18n.t('common:customPlaylistDesc')}
          </p>

          <input
            ref={inputRef}
            type="text"
            className="modal-input"
            data-dialog-initial-focus
            placeholder={placeholder} aria-label={placeholder} readOnly={creating}
            value={name}
            onChange={(e) => setName(e.target.value)}
            onKeyDown={handleKeyDown}
          />
          {failed && <div role="alert">{i18n.t('common:unknownErrorOccurred')}</div>}
        </div>

        {/* Footer */}
        <div className="modal-footer">
          <button className="modal-btn modal-btn-secondary" onClick={dismiss} disabled={creating}>
            {i18n.t('common:cancel')}
          </button>
          <button
            className="modal-btn modal-btn-primary"
            onClick={handleCreate}
            disabled={creating || !name.trim()}
          >
            {i18n.t('common:create')}
          </button>
        </div>

      </DialogSurface>
    </div>,
    document.body
  );
}
