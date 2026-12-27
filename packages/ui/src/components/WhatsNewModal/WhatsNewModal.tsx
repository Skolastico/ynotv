import { DialogSurface } from '../common/DialogSurface';
import { useTranslation } from 'react-i18next';
import ReactMarkdown from 'react-markdown';
import changelogContent from '@root/CHANGELOG.md?raw';
import './WhatsNewModal.css';

interface WhatsNewModalProps {
  isOpen: boolean;
  onClose: () => void;
  version: string;
}

export function WhatsNewModal({ isOpen, onClose, version }: WhatsNewModalProps) {
  const { t } = useTranslation('updates');
  if (!isOpen) return null;

  return (
    <div className="whats-new-overlay" onClick={(event) => {
      if (event.target === event.currentTarget) onClose();
    }}>
      <DialogSurface className="whats-new-panel" onDismiss={onClose} label={t('whatsNew')}>
        <div className="whats-new-header">
          <div className="whats-new-title-area">
            <span className="whats-new-sparkle" role="img" aria-label={t('sparkles')}>✨</span>
            <h2>{t('whatsNew')}</h2>
          </div>
          {version && <span className="whats-new-badge">v{version}</span>}
          <button className="whats-new-close" onClick={onClose} aria-label={t('close')}>
            ✕
          </button>
        </div>

        <div className="whats-new-content" tabIndex={0}>
          <div className="whats-new-intro">
            <p>{t('welcome')}</p>
          </div>
          <div className="whats-new-changelog">
            <ReactMarkdown>{changelogContent}</ReactMarkdown>
          </div>
        </div>

        <div className="whats-new-footer">
          <button className="whats-new-btn-primary" onClick={onClose}>
            {t('getStarted')}
          </button>
        </div>
      </DialogSurface>
    </div>
  );
}

export default WhatsNewModal;
