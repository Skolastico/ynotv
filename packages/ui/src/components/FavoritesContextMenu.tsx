import { ProgramMenuSurface } from './ProgramMenuSurface';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import i18n from '../i18n';

interface FavoritesContextMenuProps {
    position: { x: number; y: number };
    onClose: () => void;
    onManageFavorites: () => void;
    onHide?: () => void;
}

export function FavoritesContextMenu({
    position,
    onClose,
    onManageFavorites,
    onHide,
}: FavoritesContextMenuProps) {
    useTranslation();
    return createPortal(
        <ProgramMenuSurface position={position} label={i18n.t('common:favorites')} onClose={onClose}>
            <div className="context-menu-header" style={{ padding: '8px 12px 4px', fontSize: '11px', opacity: 0.8, textTransform: 'uppercase', letterSpacing: '0.5px' }}>
                {i18n.t('common:favorites')}
            </div>
            <button type="button" className="context-menu-item" onClick={() => { onManageFavorites(); onClose(); }}>
                ⭐ {i18n.t('contextMenu.manageFavorites')}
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
