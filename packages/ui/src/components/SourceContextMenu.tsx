import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import i18n from '../i18n';
import { ProgramMenuSurface } from './ProgramMenuSurface';

interface SourceContextMenuProps {
    sourceId: string;
    sourceName: string;
    position: { x: number; y: number };
    onClose: () => void;
    onManageCategories?: (sourceId: string, sourceName: string) => void;
    onManageVodCategories?: (sourceId: string, sourceName: string) => void;
    onEditSource?: (sourceId: string) => void;
    onEditEpg?: (sourceId: string, sourceName: string) => void;
    onCreateCategoryFolder?: (sourceId: string, sourceName: string) => void;
}

export function SourceContextMenu({
    sourceId,
    sourceName,
    position,
    onClose,
    onManageCategories,
    onManageVodCategories,
    onEditSource,
    onEditEpg,
    onCreateCategoryFolder,
}: SourceContextMenuProps) {
    useTranslation();

    return createPortal(
        <ProgramMenuSurface position={position} label={sourceName} onClose={onClose}>
            <div className="context-menu-header" title={sourceName} style={{
                padding: '8px 12px 4px', fontSize: '11px', color: 'var(--text-secondary)',
                textTransform: 'uppercase', letterSpacing: '0.5px',
                maxWidth: 'min(320px, calc(100vw - 66px))', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap',
            }}>
                {sourceName}
            </div>
            {onManageCategories && (
                <button type="button" className="context-menu-item" onClick={() => { onManageCategories(sourceId, sourceName); onClose(); }}>
                    {i18n.t('contextMenu.manageCategories')}
                </button>
            )}
            {onCreateCategoryFolder && (
                <button type="button" className="context-menu-item" onClick={() => { onCreateCategoryFolder(sourceId, sourceName); onClose(); }}>
                    {i18n.t('contextMenu.createCategoryFolder')}
                </button>
            )}
            {onManageVodCategories && (
                <button type="button" className="context-menu-item" onClick={() => { onManageVodCategories(sourceId, sourceName); onClose(); }}>
                    {i18n.t('contextMenu.manageVodCategories')}
                </button>
            )}
            {onEditSource && (
                <button type="button" className="context-menu-item" onClick={() => { onEditSource(sourceId); onClose(); }}>
                    {i18n.t('contextMenu.editSource')}
                </button>
            )}
            {onEditEpg && (
                <button type="button" className="context-menu-item" onClick={() => { onEditEpg(sourceId, sourceName); onClose(); }}>
                    {i18n.t('contextMenu.editEpg')}
                </button>
            )}
        </ProgramMenuSurface>,
        document.body
    );
}
