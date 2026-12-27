import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { ProgramMenuSurface } from '../ProgramMenuSurface';

interface MultiviewCellMenuProps {
    position: { x: number; y: number };
    channelName: string | null;
    onPlay: () => void;
    onPause: () => void;
    onReload: () => void;
    onStop: () => void;
    onClose: () => void;
}

export function MultiviewCellMenu({
    position, channelName, onPlay, onPause, onReload, onStop, onClose,
}: MultiviewCellMenuProps) {
    const { t } = useTranslation('player');
    return createPortal(
        <ProgramMenuSurface className="cell-context-menu" position={position}
            label={channelName || t('nowPlaying')} onClose={onClose}>
            {channelName && <div className="cell-context-header" title={channelName}>{channelName}</div>}
            <button className="cell-context-item" onClick={onPlay}>▶ {t('playStream')}</button>
            <button className="cell-context-item" onClick={onPause}>⏸ {t('pauseStream')}</button>
            <button className="cell-context-item" onClick={onReload}>🔄 {t('reloadStream')}</button>
            <button className="cell-context-item cell-context-danger" onClick={onStop}>⏹ {t('stopClearSlot')}</button>
        </ProgramMenuSurface>,
        document.body
    );
}
