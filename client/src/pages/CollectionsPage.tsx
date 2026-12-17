import { ArrowUp, ArrowDown } from 'lucide-react';
import { usePrefs, useCopy } from '../cinema';
import { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { Api } from '../api';
import { notify } from '../utils/notify';
import { usePlaylistStore } from '../stores/playlist';
import MediaCard from '../components/list/MediaCard';
import Pagination from '../components/list/Pagination';
import LoadingState from '../components/feedback/LoadingState';
import EmptyState from '../components/feedback/EmptyState';
import Modal from '../components/feedback/Modal';
import { showConfirm } from '../components/feedback/ConfirmDialog';
import { CloseIcon, PlayIcon } from '../components/base/Icons';
import type { Media } from '../types';

const PAGE_SIZE = 12;

interface Collection {
    id: string;
    name: string;
    description: string;
    createdAt: string;
    updatedAt: string;
    mediaCount: number;
}

/**
 * 收藏夹页面（/collections）
 * - 收藏夹卡片切换（创建/编辑/删除）
 * - 选中收藏夹后：一键播放全部 + 分段排序 + 多维筛选 + 快捷移出
 */
export default function CollectionsPage() {
    const { t } = useTranslation();
    const navigate = useNavigate();
    const playlist = usePlaylistStore();

    const [collections, setCollections] = useState<Collection[]>([]);
    const [loadingCols, setLoadingCols] = useState(true);
    const [activeId, setActiveId] = useState<string | null>(null);

    const [showEdit, setShowEdit] = useState(false);
    const [editing, setEditing] = useState<Collection | null>(null);
    const [editName, setEditName] = useState('');
    const [editDesc, setEditDesc] = useState('');
    const [saving, setSaving] = useState(false);

    const [order, setOrder] = useState<Media[]>([]);
    const [items, setItems] = useState<Media[]>([]);
    const [page, setPage] = useState(1);
    const [totalPages, setTotalPages] = useState(1);
    const [search, setSearch] = useState('');
    const mixed = usePrefs((s) => s.mixed),
        copy = useCopy();
    const [kind, setKind] = useState('favorite');
    const [typeFilter, setTypeFilter] = useState('');
    const [authorFilter, setAuthorFilter] = useState('');
    const [tagFilter, setTagFilter] = useState('');
    const [sortBy, setSortBy] = useState('position');
    const [sortOrder, setSortOrder] = useState<'asc' | 'desc'>('desc');
    const [loadingMedia, setLoadingMedia] = useState(false);

    const loadCollections = async () => {
        setLoadingCols(true);
        try {
            const data = await Api.listCollections();
            setCollections(data.collections || []);
            setActiveId((prev) => {
                const ids = (data.collections || []).map((c) => c.id);
                if (prev && ids.includes(prev)) return prev;
                return ids[0] ?? null;
            });
        } catch (err) {
            notify.error(err);
        } finally {
            setLoadingCols(false);
        }
    };

    useEffect(() => {
        void loadCollections();
    }, []);

    const selectCollection = (id: string) => {
        setActiveId(id);
        setPage(1);
        setSearch('');
        setTypeFilter('');
        setAuthorFilter('');
        setTagFilter('');
    };

    const reloadActiveMedia = () => {
        if (!activeId) return;
        setLoadingMedia(true);
        Api.listCollectionMedia(activeId, {
            page,
            limit: PAGE_SIZE,
            search: search || undefined,
            type: mixed ? typeFilter || undefined : 'video',
            authorId: authorFilter || undefined,
            tags: tagFilter || undefined,
            sortBy,
            sortOrder
        })
            .then((data) => {
                setItems(data.items || []);
                setTotalPages(data.pagination?.totalPages || 1);
            })
            .catch((err) => notify.error(err))
            .finally(() => setLoadingMedia(false));
    };

    useEffect(() => {
        if (!activeId) return;
        const timer = setTimeout(reloadActiveMedia, search || tagFilter ? 400 : 0);
        return () => clearTimeout(timer);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [activeId, page, search, mixed, typeFilter, authorFilter, tagFilter, sortBy, sortOrder]);

    const openCreate = () => {
        setEditing(null);
        setEditName('');
        setEditDesc('');
        setShowEdit(true);
    };

    const openEdit = (c: Collection) => {
        setEditing(c);
        setEditName(c.name);
        setEditDesc(c.description);
        setShowEdit(true);
    };

    const handleSave = async () => {
        const name = editName.trim();
        if (!name) {
            notify.error(t('collections.nameRequired'));
            return;
        }
        setSaving(true);
        try {
            if (editing) {
                await notify.promise(Api.updateCollection(editing.id, { name, description: editDesc.trim() }), {
                    loading: t('common.saving'),
                    success: t('collections.updated')
                });
            } else {
                const data = await notify.run(() => Api.createCollection({ kind, name, description: editDesc.trim() }));
                if (data) setActiveId(data.collection.id);
                notify.success(t('collections.created'));
            }
            setShowEdit(false);
            await loadCollections();
        } catch (err) {
            notify.error(err);
        } finally {
            setSaving(false);
        }
    };

    const handleDelete = (c: Collection) => {
        showConfirm({
            message: t('collections.confirmDelete', { name: c.name }),
            danger: true,
            confirmText: t('common.confirm'),
            cancelText: t('common.cancel'),
            onConfirm: async () => {
                try {
                    await notify.promise(Api.deleteCollection(c.id), {
                        loading: t('common.deleting'),
                        success: t('collections.deleted')
                    });
                    if (activeId === c.id) setActiveId(null);
                    await loadCollections();
                } catch (err) {
                    notify.error(err);
                }
            }
        });
    };

    const handleRemoveMedia = async (mediaId: string) => {
        if (!activeId) return;
        try {
            await notify.promise(Api.removeMediaFromCollection(activeId, mediaId), {
                loading: t('common.deleting'),
                success: t('collections.removedFromCollection')
            });
            await loadCollections();
            reloadActiveMedia();
        } catch (err) {
            notify.error(err);
        }
    };

    const handlePlayAll = async () => {
        if (!activeId) return;
        const data = await notify.run(() =>
            Api.listCollectionMedia(activeId, {
                limit: 0,
                search: search || undefined,
                type: mixed ? typeFilter || undefined : 'video',
                authorId: authorFilter || undefined,
                tags: tagFilter || undefined,
                sortBy,
                sortOrder
            })
        );
        if (!data || !data.items || data.items.length === 0) return;
        playlist.playAll(data.items, 0);
        navigate('/view/' + data.items[0].id);
    };

    const move = (index: number, delta: number) => {
        const next = order.slice();
        next.splice(index + delta, 0, ...next.splice(index, 1));
        setOrder(next);
    };
    const changeSort = (field: string) => {
        if (field === 'position') {
            setSortBy(field);
            setPage(1);
            return;
        }
        const defaultDir = field === 'title' ? 'asc' : 'desc';
        if (sortBy === field) {
            setSortOrder((o) => (o === 'asc' ? 'desc' : 'asc'));
        } else {
            setSortBy(field);
            setSortOrder(defaultDir);
        }
        setPage(1);
    };

    const sortArrow = (field: string) => (sortBy !== field ? '' : sortOrder === 'asc' ? t('library.sortAsc') : t('library.sortDesc'));
    const activeCollection = collections.find((c) => c.id === activeId);
    const hasFilter = Boolean(search || typeFilter || authorFilter || tagFilter);

    return (
        <div>
            <div className="page-header">
                <div>
                    <h1>{t('collections.title')}</h1>
                    <p>{t('collections.subtitle')}</p>
                </div>
                <div className="flex-gap-8">
                    <button className="btn btn-primary" onClick={openCreate}>
                        + {t('collections.newBtn')}
                    </button>
                </div>
            </div>

            {/* 收藏夹列表 */}
            <div className="card section-card">
                {loadingCols ? (
                    <LoadingState />
                ) : collections.length === 0 ? (
                    <EmptyState title={t('collections.emptyTitle')} description={t('collections.emptyDesc')} />
                ) : (
                    <div className="collection-chip-grid">
                        {collections.map((c) => (
                            <div key={c.id} className={`collection-chip${activeId === c.id ? ' active' : ''}`} onClick={() => selectCollection(c.id)}>
                                <div className="collection-chip-info">
                                    <div className="collection-chip-name" title={c.name}>
                                        {c.name}
                                    </div>
                                    <div className="collection-chip-count">{t('collections.mediaCount', { count: c.mediaCount })}</div>
                                </div>
                                <div className="collection-chip-actions">
                                    <button
                                        type="button"
                                        className="collection-chip-btn"
                                        onClick={(e) => {
                                            e.stopPropagation();
                                            openEdit(c);
                                        }}
                                    >
                                        {t('common.edit')}
                                    </button>
                                    <button
                                        type="button"
                                        className="collection-chip-btn danger"
                                        onClick={(e) => {
                                            e.stopPropagation();
                                            handleDelete(c);
                                        }}
                                    >
                                        {t('common.delete')}
                                    </button>
                                </div>
                            </div>
                        ))}
                    </div>
                )}
            </div>

            {/* 收藏夹内媒体 */}
            {activeCollection && (
                <div className="card section-card">
                    <div className="card-header flex-wrap">
                        <div>
                            <h2>
                                {activeCollection.name} ({activeCollection.mediaCount})
                            </h2>
                            {activeCollection.description && <p className="text-secondary text-sm mt-8">{activeCollection.description}</p>}
                        </div>
                        {items.length > 0 && (
                            <>
                                <button
                                    className="btn btn-secondary btn-sm"
                                    disabled={!activeCollection.mediaCount}
                                    onClick={async () => {
                                        if (!activeId) return;
                                        const r = await notify.run(() => Api.listCollectionMedia(activeId, { limit: 0, sortBy: 'position' }));
                                        if (r?.items?.length) setOrder(r.items);
                                    }}
                                >
                                    {copy('调整顺序', 'Reorder')}
                                </button>
                                <Modal
                                    open={order.length > 0}
                                    title={copy('调整剧集顺序', 'Episode order')}
                                    onClose={() => setOrder([])}
                                    footer={
                                        <button
                                            className="btn btn-primary"
                                            onClick={async () => {
                                                if (
                                                    activeId &&
                                                    (await notify.run(() =>
                                                        Api.reorder(
                                                            activeId,
                                                            order.map((x) => x.id)
                                                        )
                                                    ))
                                                ) {
                                                    setOrder([]);
                                                    changeSort('position');
                                                    reloadActiveMedia();
                                                }
                                            }}
                                        >
                                            {copy('保存', 'Save')}
                                        </button>
                                    }
                                >
                                    {order.map((m, i) => (
                                        <div className="device" key={m.id}>
                                            <span>
                                                {i + 1}. {m.title}
                                            </span>
                                            <button disabled={!i} aria-label={copy('上移', 'Up')} onClick={() => move(i, -1)}>
                                                <ArrowUp size={16} />
                                            </button>
                                            <button aria-label={copy('下移', 'Down')} disabled={i === order.length - 1} onClick={() => move(i, 1)}>
                                                <ArrowDown size={16} />
                                            </button>
                                        </div>
                                    ))}
                                </Modal>
                                <button className="btn btn-primary btn-sm" onClick={handlePlayAll}>
                                    <PlayIcon size={14} />
                                    {t('library.playAll')}
                                </button>
                            </>
                        )}
                    </div>

                    {/* 筛选与排序栏 */}
                    <div className="search-bar mb-16">
                        <div className="search-bar-group">
                            <input
                                className="form-input"
                                placeholder={t('collections.searchPlaceholder')}
                                value={search}
                                onChange={(e) => {
                                    setSearch(e.target.value);
                                    setPage(1);
                                }}
                            />
                            <div style={{ display: mixed ? undefined : 'none' }} className="type-pills" role="tablist">
                                {[
                                    { value: '', label: t('library.allTypes') },
                                    { value: 'video', label: t('library.video') },
                                    { value: 'audio', label: t('library.audio') },
                                    { value: 'image', label: t('library.image') }
                                ].map((opt) => (
                                    <button
                                        key={opt.value || 'all'}
                                        type="button"
                                        role="tab"
                                        aria-selected={typeFilter === opt.value}
                                        className={`type-pill${typeFilter === opt.value ? ' active' : ''}`}
                                        onClick={() => {
                                            setTypeFilter(opt.value);
                                            setPage(1);
                                        }}
                                    >
                                        {opt.label}
                                    </button>
                                ))}
                            </div>
                            <input
                                className="form-input"
                                placeholder={t('collections.authorPlaceholder')}
                                value={authorFilter}
                                onChange={(e) => {
                                    setAuthorFilter(e.target.value);
                                    setPage(1);
                                }}
                            />
                            <input
                                className="form-input"
                                placeholder={t('collections.tagPlaceholder')}
                                value={tagFilter}
                                onChange={(e) => {
                                    setTagFilter(e.target.value);
                                    setPage(1);
                                }}
                            />
                            {hasFilter && (
                                <button
                                    type="button"
                                    className="btn btn-ghost btn-sm"
                                    onClick={() => {
                                        setSearch('');
                                        setTypeFilter('');
                                        setAuthorFilter('');
                                        setTagFilter('');
                                        setPage(1);
                                    }}
                                >
                                    <CloseIcon size={13} />
                                    {t('common.clear')}
                                </button>
                            )}
                        </div>
                        <div className="search-bar-group">
                            <span className="sort-label">{t('library.sortLabel')}</span>
                            <div className="sort-group">
                                {[
                                    { key: 'position', label: copy('剧集顺序', 'Episode order') },
                                    { key: 'createdAt', label: t('collections.sortFavTime') },
                                    { key: 'mediaCreatedAt', label: t('collections.sortMediaTime') },
                                    { key: 'title', label: t('library.sortByTitle') }
                                ].map((s) => (
                                    <button key={s.key} type="button" className={`btn btn-ghost ${sortBy === s.key ? 'active' : ''}`} onClick={() => changeSort(s.key)}>
                                        {s.label}
                                        {s.key !== 'position' && sortArrow(s.key)}
                                    </button>
                                ))}
                            </div>
                        </div>
                    </div>

                    {loadingMedia && items.length === 0 ? (
                        <LoadingState />
                    ) : items.length === 0 ? (
                        <p className="text-muted">{t('collections.emptyMedia')}</p>
                    ) : (
                        <>
                            <div className={`grid grid-2${loadingMedia ? ' grid-loading' : ''}`}>
                                {items.map((item) => (
                                    <MediaCard
                                        key={item.id}
                                        media={item}
                                        collectionId={activeId || undefined}
                                        onRemove={() => handleRemoveMedia(item.id)}
                                        removeTitle={t('collections.removeItem')}
                                    />
                                ))}
                            </div>
                            <Pagination page={page} totalPages={totalPages} onPageChange={setPage} />
                        </>
                    )}
                </div>
            )}

            {/* 新建/编辑弹窗 */}
            <Modal
                open={showEdit}
                title={editing ? t('collections.editTitle') : t('collections.createTitle')}
                onClose={() => setShowEdit(false)}
                footer={
                    <>
                        <button className="btn btn-primary" onClick={handleSave} disabled={saving}>
                            {saving ? t('common.saving') : t('common.save')}
                        </button>
                        <button className="btn btn-secondary" onClick={() => setShowEdit(false)}>
                            {t('common.cancel')}
                        </button>
                    </>
                }
            >
                <div className="form-group">
                    <label>{t('collections.nameLabel')}</label>
                    <input className="form-input" value={editName} onChange={(e) => setEditName(e.target.value)} placeholder={t('collections.namePlaceholder')} autoFocus />
                    {!editing && (
                        <select className="form-input" value={kind} onChange={(e) => setKind(e.target.value)}>
                            <option value="favorite">{copy('收藏夹', 'Favorites')}</option>
                            <option value="series">{copy('系列', 'Series')}</option>
                            <option value="playlist">{copy('播放列表', 'Playlist')}</option>
                        </select>
                    )}
                </div>
                <div className="form-group">
                    <label>{t('collections.descLabel')}</label>
                    <textarea className="form-input" value={editDesc} onChange={(e) => setEditDesc(e.target.value)} placeholder={t('collections.descPlaceholder')} rows={2} />
                </div>
            </Modal>
        </div>
    );
}
