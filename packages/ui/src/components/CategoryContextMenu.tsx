import { useState, useEffect } from 'react';
import { createPortal } from 'react-dom';
import { db } from '../db';
import { useTranslation } from 'react-i18next';
import i18n from '../i18n';
import { ProgramMenuSurface } from './ProgramMenuSurface';

interface CategoryContextMenuProps {
    categoryId: string;
    categoryName: string;
    sourceId: string;
    sourceName: string;
    position: { x: number; y: number };
    onClose: () => void;
    onManageCategories?: (sourceId: string, sourceName: string) => void;
    onHideCategory?: (categoryId: string) => void;
    onRenameCategory?: (categoryId: string, currentName: string) => void;
    isPinned?: boolean;
    onPin?: () => void;
    onUnpin?: () => void;
    onOpenLogoEditor?: (categoryId: string, categoryName: string, sourceId: string) => void;
}

export function CategoryContextMenu({
    categoryId,
    categoryName,
    sourceId,
    sourceName,
    position,
    onClose,
    onManageCategories,
    onHideCategory,
    onRenameCategory,
    isPinned,
    onPin,
    onUnpin,
    onOpenLogoEditor,
}: CategoryContextMenuProps) {
    useTranslation();
    
    // Submenu state
    const [currentView, setCurrentView] = useState<'main' | 'playlist_add'>('main');
    const [playlists, setPlaylists] = useState<any[]>([]);
    const [addingToPlaylist, setAddingToPlaylist] = useState<string | null>(null);

    // Load playlists when user opens the playlist submenu
    useEffect(() => {
        if (currentView !== 'playlist_add') return;
        let isMounted = true;

        const loadPlaylistsAndSources = async () => {
            try {
                const customList = await db.customPlaylists.toArray();
                let realList: any[] = [];
                if (window.storage) {
                    const res = await window.storage.getSources();
                    if (res.success && res.data) {
                        realList = res.data
                            .filter((s: any) => s.enabled !== false)
                            .map((s: any) => ({
                                playlist_id: s.id,
                                name: s.name,
                                isCustom: false
                            }));
                    }
                }

                if (!isMounted) return;

                const mappedCustom = customList.map(item => ({
                    playlist_id: item.playlist_id,
                    name: item.name,
                    isCustom: true
                }));

                const combined = [...mappedCustom, ...realList].sort((a, b) =>
                    a.name.localeCompare(b.name)
                );

                setPlaylists(combined);
            } catch (err) {
                console.error("Failed to load playlists/sources:", err);
                if (isMounted) setPlaylists([]);
            }
        };

        loadPlaylistsAndSources();
        return () => { isMounted = false; };
    }, [currentView]);

    if (currentView === 'playlist_add') {
        return createPortal(
            <ProgramMenuSurface
                position={position} onClose={onClose}
                label={categoryName} view={currentView} minWidth={220}
            >
                <div className="context-menu-header" style={{ padding: '8px 12px 4px', fontSize: '11px', opacity: 0.6, textTransform: 'uppercase', letterSpacing: '0.5px' }}>
                    {i18n.t('contextMenu.addCategoryToPlaylist')}
                </div>
                <div className="context-menu-separator" />
                <div className="context-menu-scrollable-container">
                    {playlists.length === 0 && (
                        <div style={{ padding: '10px 16px', opacity: 0.5, fontSize: '0.85rem' }}>
                            {i18n.t('contextMenu.noPlaylistsYet')}
                        </div>
                    )}
                    {playlists.map(playlist => (
                        <button type="button"
                            key={playlist.playlist_id}
                            className="context-menu-item"
                            disabled={addingToPlaylist !== null}
                            onClick={async () => {
                                setAddingToPlaylist(playlist.playlist_id);
                                try {
                                    const { addCategoryToPlaylist } = await import('../services/playlist-editor');
                                    await addCategoryToPlaylist(playlist.playlist_id, sourceId, categoryId);
                                } finally {
                                    setAddingToPlaylist(null);
                                    onClose();
                                }
                            }}
                            style={{
                                opacity: addingToPlaylist === playlist.playlist_id ? 0.5 : 1
                            }}
                        >
                            <span>
                                {addingToPlaylist === playlist.playlist_id ? '⏳ ' : ''}{playlist.name}
                            </span>
                            {!playlist.isCustom && (
                                <span style={{
                                    fontSize: '9px',
                                    opacity: 0.6,
                                    border: '1px solid var(--text-secondary, #888)',
                                    borderRadius: '3px',
                                    padding: '1px 4px',
                                    marginLeft: 'auto',
                                    textTransform: 'uppercase',
                                    letterSpacing: '0.5px',
                                    flexShrink: 0
                                }}>
                                    {i18n.t('contextMenu.source')}
                                </span>
                            )}
                        </button>
                    ))}
                </div>
                <div className="context-menu-separator" />
                <button type="button" className="context-menu-item context-menu-item-secondary" onClick={() => setCurrentView('main')}>
                    ← {i18n.t('contextMenu.back')}
                </button>
            </ProgramMenuSurface>,
            document.body
        );
    }

    return createPortal(
        <ProgramMenuSurface
            position={position} onClose={onClose}
            label={categoryName} view={currentView}
        >
            <div className="context-menu-header" style={{ padding: '8px 12px 4px', fontSize: '11px', opacity: 0.6, textTransform: 'uppercase', letterSpacing: '0.5px' }}>
                {categoryName}
            </div>
            {isPinned ? (
                onUnpin && (
                    <button type="button" className="context-menu-item" onClick={() => { onUnpin(); onClose(); }}>
                        📌 {i18n.t('contextMenu.unpinCategory')}
                    </button>
                )
            ) : (
                onPin && (
                    <button type="button" className="context-menu-item" onClick={() => { onPin(); onClose(); }}>
                        📌 {i18n.t('contextMenu.pinToTop')}
                    </button>
                )
            )}
            {onRenameCategory && (
                <button type="button" className="context-menu-item" onClick={() => { onRenameCategory(categoryId, categoryName); onClose(); }}>
                    {i18n.t('contextMenu.renameCategory')}
                </button>
            )}
            {onManageCategories && (
                <button type="button" className="context-menu-item" onClick={() => { onManageCategories(sourceId, sourceName); onClose(); }}>
                    {i18n.t('contextMenu.manageCategories')}
                </button>
            )}
            {onHideCategory && (
                <button type="button" className="context-menu-item" onClick={() => { onHideCategory(categoryId); onClose(); }}>
                    {i18n.t('contextMenu.hideCategory')}
                </button>
            )}
            {onOpenLogoEditor && (
                <button type="button" className="context-menu-item" onClick={() => { onOpenLogoEditor(categoryId, categoryName, sourceId); onClose(); }}>
                    🖼️ {i18n.t('contextMenu.logoEditor')}
                </button>
            )}
            <button type="button"
                className="context-menu-item"
                onClick={() => {
                    if (typeof (window as any).openChannelProbe === 'function') {
                        (window as any).openChannelProbe(sourceId, categoryId);
                    }
                    onClose();
                }}
            >
                {i18n.t('contextMenu.probeCategory')}
            </button>
            <button type="button" className="context-menu-item" onClick={() => setCurrentView('playlist_add')}>
                {i18n.t('contextMenu.addToPlaylist')} →
            </button>
        </ProgramMenuSurface>,
        document.body
    );
}

