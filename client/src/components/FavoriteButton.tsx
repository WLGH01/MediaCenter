import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Api } from '../api';
import { notify } from '../utils/notify';
import { useAuthStore } from '../stores/auth';
import Modal from './feedback/Modal';

interface Props {
    mediaId: string;
}

interface CollectionBrief {
    id: string;
    name: string;
    mediaCount: number;
}

/**
 * 收藏按钮：点击弹出收藏夹选择器（可新建收藏夹、多选收藏夹）
 * - 自动预加载当前媒体的已收藏数量（已登录时）
 * - 未登录：点击提示登录
 * - 已收藏的收藏夹打勾，点击切换收藏状态
 */
export default function FavoriteButton({ mediaId }: Props) {
    const { t } = useTranslation();
    const auth = useAuthStore();
    const [open, setOpen] = useState(false);
    const [collections, setCollections] = useState<CollectionBrief[]>([]);
    const [selected, setSelected] = useState<Set<string>>(new Set());
    const [loading, setLoading] = useState(false);
    const [newName, setNewName] = useState('');
    const [creating, setCreating] = useState(false);

    // 预加载收藏夹归属状态，按钮直接显示 ★ 已收藏
    useEffect(() => {
        if (!auth.isLoggedIn) {
            setSelected(new Set());
            return;
        }
        let cancelled = false;
        Api.getMediaCollections(mediaId)
            .then((favData) => {
                if (!cancelled) setSelected(new Set(favData.collectionIds || []));
            })
            .catch(() => { /* silent */ });
        return () => { cancelled = true; };
    }, [mediaId, auth.isLoggedIn]);

    const loadState = async () => {
        setLoading(true);
        try {
            const [colData, favData] = await Promise.all([
                Api.listCollections(),
                Api.getMediaCollections(mediaId)
            ]);
            setCollections((colData.collections || []).map((c) => ({ id: c.id, name: c.name, mediaCount: c.mediaCount })));
            setSelected(new Set(favData.collectionIds || []));
        } catch (err) {
            notify.error(err);
        } finally {
            setLoading(false);
        }
    };

    const openModal = () => {
        if (!auth.isLoggedIn) {
            notify.error(t('auth.loginRequired'));
            return;
        }
        setOpen(true);
        void loadState();
    };

    const toggleCollection = async (collectionId: string) => {
        const isFav = selected.has(collectionId);
        try {
            if (isFav) {
                await notify.promise(Api.removeMediaFromCollection(collectionId, mediaId), {
                    loading: t('collections.removing'),
                    success: t('collections.unfavorited')
                });
                setSelected((prev) => {
                    const next = new Set(prev);
                    next.delete(collectionId);
                    return next;
                });
                setCollections((prev) => prev.map((c) => c.id === collectionId ? { ...c, mediaCount: Math.max(0, c.mediaCount - 1) } : c));
            } else {
                await notify.promise(Api.addMediaToCollection(collectionId, [mediaId]), {
                    loading: t('collections.favoriting'),
                    success: t('collections.favorited')
                });
                setSelected((prev) => new Set(prev).add(collectionId));
                setCollections((prev) => prev.map((c) => c.id === collectionId ? { ...c, mediaCount: c.mediaCount + 1 } : c));
            }
        } catch (err) {
            notify.error(err);
        }
    };

    const handleCreate = async () => {
        const name = newName.trim();
        if (!name) {
            notify.error(t('collections.nameRequired'));
            return;
        }
        setCreating(true);
        try {
            const data = await Api.createCollection({ name });
            setCollections((prev) => [...prev, { id: data.collection.id, name: data.collection.name, mediaCount: 1 }]);
            await Api.addMediaToCollection(data.collection.id, [mediaId]);
            setSelected((prev) => new Set(prev).add(data.collection.id));
            setNewName('');
            notify.success(t('collections.createdAndFavorited'));
        } catch (err) {
            notify.error(err);
        } finally {
            setCreating(false);
        }
    };

    return (
        <>
            <button className={`btn btn-sm ${selected.size > 0 ? 'btn-primary' : 'btn-secondary'}`} onClick={openModal}>
                {selected.size > 0 ? t('collections.favoritedBadge', { count: selected.size }) : t('collections.favoriteBtn')}
            </button>

            <Modal open={open} title={t('collections.modalTitle')} onClose={() => setOpen(false)} footer={null}>
                {loading ? (
                    <p className="text-muted">{t('common.loading')}</p>
                ) : (
                    <>
                        <div className="flex-gap-8 mb-16">
                            <input
                                className="form-input flex-1"
                                placeholder={t('collections.newPlaceholder')}
                                value={newName}
                                onChange={(e) => setNewName(e.target.value)}
                                onKeyDown={(e) => e.key === 'Enter' && handleCreate()}
                            />
                            <button className="btn btn-primary" onClick={handleCreate} disabled={creating}>
                                {creating ? '...' : t('collections.createShort')}
                            </button>
                        </div>

                        {collections.length === 0 ? (
                            <p className="text-muted">{t('collections.modalEmpty')}</p>
                        ) : (
                            <div style={{ maxHeight: '300px', overflowY: 'auto' }}>
                                {collections.map((c) => (
                                    <label
                                        key={c.id}
                                        style={{
                                            display: 'flex',
                                            alignItems: 'center',
                                            padding: '10px 4px',
                                            cursor: 'pointer',
                                            borderBottom: '1px solid var(--border-light)'
                                        }}
                                    >
                                        <input
                                            type="checkbox"
                                            checked={selected.has(c.id)}
                                            onChange={() => toggleCollection(c.id)}
                                            style={{ marginRight: '10px', accentColor: 'var(--primary)' }}
                                        />
                                        <div style={{ flex: 1 }}>
                                            <div style={{ fontWeight: 500 }}>{c.name}</div>
                                            <div className="text-xs text-secondary">{t('collections.mediaCount', { count: c.mediaCount })}</div>
                                        </div>
                                    </label>
                                ))}
                            </div>
                        )}
                    </>
                )}
            </Modal>
        </>
    );
}
