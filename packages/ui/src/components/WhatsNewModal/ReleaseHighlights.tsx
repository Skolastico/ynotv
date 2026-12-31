import { useTranslation } from 'react-i18next';
import './ReleaseHighlights.css';

export function ReleaseHighlights() {
  const { t } = useTranslation('updates');
  return (
    <ul className="release-highlights">
      <li>{t('guideAndRadioCpu')}</li>
      <li>{t('missingHlsSegment')}</li>
      <li>{t('unavailableChannels')}</li>
    </ul>
  );
}
