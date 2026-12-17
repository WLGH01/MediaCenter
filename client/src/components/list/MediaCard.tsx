import { quality, usePrefs, useCopy } from '../../cinema';
import { Api } from '../../api';
import { useRef } from 'react';
import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { resolveApiUrl } from '../../api';
import type { Media } from '../../types';
import { formatDate, formatDuration, formatFileSize, getMediaIcon, getMediaType, getMediaTypeLabel } from '../../utils';
import { obtainThumbnailUrl } from '../../utils/thumbnails';
import { usePlaylistStore } from '../../stores/playlist';
import { notify } from '../../utils/notify';
import { CheckIcon, CloseIcon, PlayIcon, QueueAddIcon } from '../base/Icons';

/**
 * 媒体卡片所需字段子集：
 * 兼容完整 Media（媒体库）与 stats.recent 的部分字段（首页），避免强依赖后端返回完整对象
 */
export type CardMedia = Pick<Media, 'id' | 'title' | 'mimeType' | 'fileSize' | 'createdAt'> & {
    height?: number;
    duration?: number | null;
    streamUrl?: string;
    thumbUrl?: string | null;
    deletedAt?: string | null;
    uploaderId?: string;
    uploaderName?: string | null;
    authorId?: string | null;
    authorName?: string | null;
    tags?: { id: string; name: string }[];
};

interface MediaCardProps {
    collectionId?: string;
    media: CardMedia;
    /** 显示上传者链接（默认 true） */
    showUploader?: boolean;
    /** 显示作者链接（默认 true） */
    showAuthor?: boolean;
    /** 视图布局（grid 卡片 / list 紧凑行） */
    layout?: 'grid' | 'list';
    /** 批量选择模式 */
    selectable?: boolean;
    selected?: boolean;
    onSelectToggle?: (id: string) => void;
    /** 观看进度百分比（0~100，用于继续观看卡片） */
    progressPercent?: number;
    /** 可选移除回调（如在收藏夹内快速移出） */
    onRemove?: () => void;
    removeTitle?: string;
    /** 卡片正文附加内容（如标签列表），渲染在元信息之后 */
    children?: React.ReactNode;
}

/**
 * 媒体卡片（自包含组件）
 * - 缩略图：优先服务端 thumbUrl；无则客户端生成（thumbnails 内部全局并发受限）
 * - 支持批量选择模式、grid/list 双视图、时长徽章、加入队列、进度条
 */
export default function MediaCard({
    collectionId,
    media,
    showUploader = true,
    showAuthor = true,
    layout = 'grid',
    selectable = false,
    selected = false,
    onSelectToggle,
    progressPercent,
    onRemove,
    removeTitle,
    children
}: MediaCardProps) {
    const { t } = useTranslation();
    const navigate = useNavigate();
    const enabled = usePrefs((s) => s.preview);
    const [preview, setPreview] = useState('');
    const [hover, setHover] = useState(false);
    useEffect(() => {
        if (!hover || !enabled || selectable || !media.mimeType.startsWith('video/')) return;
        let active = true;
        const timer = setTimeout(async () => {
            try {
                const r = await Api.refreshStreamToken(media.id);
                if (active) setPreview(resolveApiUrl(r.streamUrl));
            } catch {}
        }, 450);
        return () => {
            active = false;
            clearTimeout(timer);
            setPreview('');
        };
    }, [hover, enabled, selectable, media.id]);

    const [thumbSrc, setThumbSrc] = useState<string | null>(media.thumbUrl ? resolveApiUrl(media.thumbUrl) : null);

    useEffect(() => {
        setThumbSrc(media.thumbUrl ? resolveApiUrl(media.thumbUrl) : null);
    }, [media.id, media.thumbUrl]);

    useEffect(() => {
        if (thumbSrc) return;
        if (!media.mimeType.startsWith('video/')) return;
        let cancelled = false;
        void (async () => obtainThumbnailUrl(media.id, resolveApiUrl(media.streamUrl || (await Api.refreshStreamToken(media.id)).streamUrl)))()
            .catch(() => null)
            .then((url) => {
                if (!cancelled && url) setThumbSrc(url);
            });
        return () => {
            cancelled = true;
        };
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [media.id, media.thumbUrl, media.mimeType, media.streamUrl, thumbSrc]);

    const kind = getMediaType(media.mimeType);
    const durationText = media.duration != null && media.duration > 0 ? formatDuration(media.duration) : '';

    const handleQueueAdd = (e: React.MouseEvent) => {
        e.stopPropagation();
        const st = usePlaylistStore.getState();
        if (st.queue.some((item) => item.id === media.id)) {
            notify.info(t('view.alreadyInQueue'));
            return;
        }
        st.append([media as Media]);
        if (st.currentIndex < 0) {
            usePlaylistStore.setState({ currentIndex: 0 });
        }
        notify.success(t('view.addedToQueue'));
    };

    const handleCardClick = () => {
        if (selectable && onSelectToggle) {
            onSelectToggle(media.id);
            return;
        }
        navigate('/view/' + media.id + (collectionId ? '?collection=' + collectionId : ''));
    };

    return (
        <div
            className={`media-card${layout === 'list' ? ' media-card-list' : ''}${selectable ? ' selectable' : ''}${selected ? ' selected' : ''}`}
            onClick={handleCardClick}
            tabIndex={0}
            role="link"
            aria-label={media.title}
            onPointerEnter={(e) => {
                if (e.pointerType === 'mouse' && !matchMedia('(prefers-reduced-motion: reduce)').matches) setHover(true);
            }}
            onPointerLeave={() => setHover(false)}
            onKeyDown={(e) => {
                if (e.target === e.currentTarget && e.key === 'Enter') handleCardClick();
            }}
        >
            <div className="media-card-thumb">
                {thumbSrc ? (
                    <img
                        src={thumbSrc}
                        alt={media.title}
                        onError={() => {
                            if (thumbSrc === resolveApiUrl(media.thumbUrl)) setThumbSrc(null);
                        }}
                        className="img-cover"
                        loading="lazy"
                    />
                ) : media.mimeType.startsWith('image/') && media.streamUrl ? (
                    <img src={resolveApiUrl(media.streamUrl)} alt={media.title} className="img-cover" loading="lazy" />
                ) : (
                    <span className="media-thumb-fallback">{getMediaIcon(media.mimeType)}</span>
                )}

                {preview && (
                    <video
                        className="preview"
                        muted
                        playsInline
                        autoPlay
                        src={preview + '#t=' + Math.floor((media.duration || 0) * 0.15)}
                        onTimeUpdate={(e) => {
                            if (e.currentTarget.currentTime > Math.floor((media.duration || 0) * 0.15) + 7) e.currentTarget.pause();
                        }}
                        onError={() => setPreview('')}
                    />
                )}
                {selectable && (
                    <span className="media-card-select-box" aria-hidden="true">
                        {selected && <CheckIcon size={14} />}
                    </span>
                )}

                {!selectable && (
                    <div className="media-card-hover-overlay" aria-hidden="true">
                        <span className="media-card-play-pill">
                            <PlayIcon size={18} />
                        </span>
                    </div>
                )}

                {media.deletedAt ? (
                    <span className="media-card-deleted-badge">{t('common.deleted')}</span>
                ) : (
                    <span className={`media-type-badge badge-${kind}`}>{kind === 'video' ? quality(media.height) : getMediaTypeLabel(media.mimeType)}</span>
                )}

                {durationText && <span className="media-duration-badge">{durationText}</span>}

                {!selectable && (
                    <div className="media-card-quick-actions">
                        <button type="button" className="media-card-action-btn" title={t('view.addToQueue')} aria-label={t('view.addToQueue')} onClick={handleQueueAdd}>
                            <QueueAddIcon size={14} />
                        </button>
                        {onRemove && (
                            <button
                                type="button"
                                className="media-card-action-btn danger"
                                title={removeTitle || t('common.delete')}
                                aria-label={removeTitle || t('common.delete')}
                                onClick={(e) => {
                                    e.stopPropagation();
                                    onRemove();
                                }}
                            >
                                <CloseIcon size={14} />
                            </button>
                        )}
                    </div>
                )}

                {progressPercent !== undefined && progressPercent > 0 && (
                    <div className="media-card-progress" aria-hidden="true">
                        <div className="media-card-progress-fill" style={{ width: `${Math.min(100, Math.max(2, progressPercent))}%` }} />
                    </div>
                )}
            </div>

            <div className="media-card-body">
                <h3 title={media.title}>{media.title}</h3>
                <div className="media-meta">
                    {layout === 'list' && !!media.fileSize && <span>{formatFileSize(media.fileSize)}</span>}
                    <span>{formatDate(media.createdAt, t)}</span>
                    {showUploader && media.uploaderName && media.uploaderId && (
                        <span
                            className="media-uploader"
                            title={t('meta.uploaderLabel')}
                            onClick={(e) => {
                                if (selectable) return;
                                e.stopPropagation();
                                navigate('/user/' + encodeURIComponent(media.uploaderId!));
                            }}
                        >
                            {media.uploaderName}
                        </span>
                    )}
                    {showAuthor && media.authorName && media.authorId && (
                        <span
                            className="media-author"
                            title={t('meta.authorLabel')}
                            onClick={(e) => {
                                if (selectable) return;
                                e.stopPropagation();
                                navigate('/author/' + encodeURIComponent(media.authorId!));
                            }}
                        >
                            {media.authorName}
                        </span>
                    )}
                </div>
                {children}
            </div>
        </div>
    );
}
