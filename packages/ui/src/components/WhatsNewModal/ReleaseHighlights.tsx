import { useTranslation } from 'react-i18next';
import './ReleaseHighlights.css';

export function ReleaseHighlights() {
  const { t } = useTranslation('updates');
  return (
    <ul className="release-highlights">
      <li>{t('liveRewindMemory')}</li>
      <li>{t('guideChannelKeys')}</li>
      <li>{t('liveReconnect')}</li>
    </ul>
  );
}
