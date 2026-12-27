import { ProgramMenuSurface } from './ProgramMenuSurface';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import i18n from '../i18n';

interface RecentChannelsContextMenuProps {
    position: { x: number; y: number };
    onClose: () => void;
    onClearRecent: () => void;
    onHide?: () => void;
}

export function RecentChannelsContextMenu({
    position,
    onClose,
    onClearRecent,
    onHide,
}: RecentChannelsContextMenuProps) {
    useTranslation();
    return createPortal(
        <ProgramMenuSurface position={position} label={i18n.t('contextMenu.recentlyViewed')} onClose={onClose}>
            <div className="context-menu-header" style={{ padding: '8px 12px 4px', fontSize: '11px', opacity: 0.8, textTransform: 'uppercase', letterSpacing: '0.5px' }}>
                {i18n.t('contextMenu.recentlyViewed')}
            </div>
            <button type="button" className="context-menu-item" onClick={() => { onClearRecent(); onClose(); }}>
                🗑️ {i18n.t('contextMenu.clearRecentChannels')}
            </button>
            {onHide && (
                <button type="button" className="context-menu-item" onClick={() => { onHide(); onClose(); }}>
                    🚫 {i18n.t('contextMenu.hideCategory')}
                </button>
            )}
        </ProgramMenuSurface>,
        document.body
    );
}
