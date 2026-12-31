import { useTranslation } from 'react-i18next';
import './ReleaseHighlights.css';

export function ReleaseHighlights() {
  const { t } = useTranslation('updates');
  return (
    <ul className="release-highlights">
      <li>{t('savedChannelGrids')}</li>
      <li>{t('instantRecording')}</li>
      <li>{t('safePlaylistSync')}</li>
    </ul>
  );
}
