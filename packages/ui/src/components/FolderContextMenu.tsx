import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import i18n from '../i18n';
import { ProgramMenuSurface } from './ProgramMenuSurface';

interface FolderContextMenuProps {
    folderId: string;
    folderName: string;
    sourceId: string;
    sourceName: string;
    position: { x: number; y: number };
    onClose: () => void;
    isPinned?: boolean;
    onPin?: () => void;
    onUnpin?: () => void;
    onManageCategories?: (sourceId: string, sourceName: string) => void;
    onManageFolder?: (folderId: string, folderName: string, sourceId: string, sourceName: string) => void;
}

export function FolderContextMenu({
    folderId,
    folderName,
    sourceId,
    sourceName,
    position,
    onClose,
    isPinned,
    onPin,
    onUnpin,
    onManageCategories,
    onManageFolder,
}: FolderContextMenuProps) {
    useTranslation();

    return createPortal(
        <ProgramMenuSurface position={position} label={folderName} onClose={onClose}>
            <div className="context-menu-header" title={folderName} style={{
                padding: '8px 12px 4px', fontSize: '11px', color: 'var(--text-secondary)',
                textTransform: 'uppercase', letterSpacing: '0.5px',
                maxWidth: 'min(320px, calc(100vw - 66px))', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap',
            }}>
                <span aria-hidden="true">📁 </span>{folderName}
            </div>
            {isPinned ? (
                onUnpin && (
                    <button type="button" className="context-menu-item" onClick={() => { onUnpin(); onClose(); }}>
                        <span aria-hidden="true">📌</span> {i18n.t('contextMenu.unpinFolder')}
                    </button>
                )
            ) : (
                onPin && (
                    <button type="button" className="context-menu-item" onClick={() => { onPin(); onClose(); }}>
                        <span aria-hidden="true">📌</span> {i18n.t('contextMenu.pinFolderTop')}
                    </button>
                )
            )}
            {onManageFolder && (
                <button type="button" className="context-menu-item" onClick={() => { onManageFolder(folderId, folderName, sourceId, sourceName); onClose(); }}>
                    <span aria-hidden="true">📂</span> {i18n.t('contextMenu.manageFolder')}
                </button>
            )}
            {onManageCategories && (
                <button type="button" className="context-menu-item" onClick={() => { onManageCategories(sourceId, sourceName); onClose(); }}>
                    <span aria-hidden="true">⚙️</span> {i18n.t('contextMenu.manageCategories')}
                </button>
            )}
        </ProgramMenuSurface>,
        document.body
    );
}
