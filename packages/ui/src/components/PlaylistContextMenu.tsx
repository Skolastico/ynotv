import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import i18n from '../i18n';
import { ProgramMenuSurface } from './ProgramMenuSurface';

interface PlaylistContextMenuProps {
    playlistId: string;
    playlistName: string;
    position: { x: number; y: number };
    onClose: () => void;
    onEditContents: () => void;
    onManageCategories?: () => void;
    onCreateCategoryFolder?: () => void;
    onExportM3u: () => void;
    onRename: () => void;
    onDelete: () => void;
}

export function PlaylistContextMenu({
    playlistName,
    position,
    onClose,
    onEditContents,
    onManageCategories,
    onCreateCategoryFolder,
    onExportM3u,
    onRename,
    onDelete,
}: PlaylistContextMenuProps) {
    useTranslation();

    return createPortal(
        <ProgramMenuSurface position={position} label={playlistName} onClose={onClose} minWidth={240}>
            <div className="context-menu-header" title={playlistName} style={{
                paddingInline: '8px',
                maxWidth: 'min(320px, calc(100vw - 66px))', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap',
            }}>
                {playlistName}
            </div>
            <button type="button"
                className="context-menu-item"
                onClick={() => {
                    onEditContents();
                    onClose();
                }}
            >
                {i18n.t('contextMenu.editContents')}
            </button>
            {onManageCategories && (
                <button type="button"
                    className="context-menu-item"
                    onClick={() => {
                        onManageCategories();
                        onClose();
                    }}
                >
                    {i18n.t('contextMenu.manageCategories')}
                </button>
            )}
            {onCreateCategoryFolder && (
                <button type="button"
                    className="context-menu-item"
                    onClick={() => {
                        onCreateCategoryFolder();
                        onClose();
                    }}
                >
                    {i18n.t('contextMenu.createCategoryFolder')}
                </button>
            )}
            <button type="button"
                className="context-menu-item"
                onClick={() => {
                    onExportM3u();
                    onClose();
                }}
            >
                {i18n.t('contextMenu.exportM3u')}
            </button>
            <button type="button"
                className="context-menu-item"
                onClick={() => {
                    onRename();
                    onClose();
                }}
            >
                {i18n.t('contextMenu.rename')}
            </button>
            <button type="button"
                className="context-menu-item"
                onClick={() => {
                    onDelete();
                    onClose();
                }}
                style={{ color: 'var(--status-danger-text)' }}
            >
                {i18n.t('common:delete')}
            </button>
        </ProgramMenuSurface>,
        document.body
    );
}
