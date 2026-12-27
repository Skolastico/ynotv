import { useTranslation } from 'react-i18next';
import './ReleaseHighlights.css';

export function ReleaseHighlights() {
  const { t } = useTranslation('updates');
  return (
    <ul className="release-highlights">
      <li>{t('gameAlerts')}</li>
      <li>{t('tvTransfer')}</li>
      <li>{t('forkUpdates')}</li>
    </ul>
  );
}
