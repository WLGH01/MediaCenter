import { useEffect } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { useQuery } from '@tanstack/react-query';
import { Api } from '../api';
import { useAuthStore } from '../stores/auth';
import { usePlaybackHistory } from '../stores/playbackHistory';
import { queryClient } from '../queryClient';
import { formatFileSize } from '../utils';
import TagList from '../components/list/TagList';
import MediaCard from '../components/list/MediaCard';
import LoadingState from '../components/feedback/LoadingState';
import { ClockIcon, FilmIcon, GridIcon, ImageIcon, MusicIcon, TrashIcon } from '../components/base/Icons';

/**
 * 首页概览（Home）
 * - 顶部渐变 Hero 欢迎区与快捷入口
 * - 媒体统计卡片（支持点击直达对应类型媒体库）与类型占比可视化条
 * - 继续观看 / 最近浏览（基于本地播放进度记录）
 * - 最近上传（可见范围内，点击进入播放）
 */
export default function HomePage() {
    const { t } = useTranslation();
    const navigate = useNavigate();
    const token = useAuthStore((s) => s.token);
    const isAdmin = useAuthStore((s) => s.isAdmin);
    const historyItems = usePlaybackHistory((s) => s.items);
    const removeHistory = usePlaybackHistory((s) => s.removeEntry);
    const clearHistory = usePlaybackHistory((s) => s.clearHistory);

    const { data, isFetching } = useQuery({
        queryKey: ['stats', !!token],
        queryFn: () => Api.getStats()
    });

    // SSE 媒体变更 → 刷新统计（防抖合并突发推送）
    useEffect(() => {
        let timer: ReturnType<typeof setTimeout> | null = null;
        const onMediaUpdated = () => {
            if (timer) clearTimeout(timer);
            timer = setTimeout(() => {
                timer = null;
                void queryClient.invalidateQueries({ queryKey: ['stats'] });
            }, 400);
        };
        window.addEventListener('mediacenter:media-updated', onMediaUpdated);
        return () => {
            window.removeEventListener('mediacenter:media-updated', onMediaUpdated);
            if (timer) clearTimeout(timer);
        };
    }, []);

    const stats = data?.media;
    const recent = data?.recent || [];
    const continueItems = historyItems.slice(0, 4);

    const totalCount = stats?.total || 0;
    const videoPct = totalCount > 0 ? (stats!.video / totalCount) * 100 : 0;
    const audioPct = totalCount > 0 ? (stats!.audio / totalCount) * 100 : 0;
    const imagePct = totalCount > 0 ? (stats!.image / totalCount) * 100 : 0;

    return (
        <div className="dashboard">
            <div className="dashboard-hero">
                <div>
                    <h1 className="dashboard-hero-title">{t('dashboard.title')}</h1>
                    <p className="dashboard-hero-subtitle">{t('dashboard.subtitle')}</p>
                </div>
                <div className="dashboard-hero-actions">
                    <Link to="/library" className="btn btn-primary">
                        {t('dashboard.browse')}
                    </Link>
                    {token && (
                        <Link to="/upload" className="btn btn-secondary">
                            {t('dashboard.upload')}
                        </Link>
                    )}
                    {token && (
                        <Link to="/collections" className="btn btn-secondary">
                            {t('nav.collections')}
                        </Link>
                    )}
                    {isAdmin && (
                        <Link to="/admin" className="btn btn-secondary">
                            {t('dashboard.admin')}
                        </Link>
                    )}
                </div>
            </div>

            {!token && (
                <div className="card section-card dashboard-login-hint">
                    <span>{t('dashboard.loginHint')}</span>
                </div>
            )}

            {isFetching && !data ? (
                <LoadingState />
            ) : (
                <>
                    {stats && (
                        <>
                            <div className="stat-grid">
                                <div className="stat-card stat-card-clickable" onClick={() => navigate('/library')}>
                                    <div className="stat-card-top">
                                        <span className="stat-card-icon"><GridIcon size={18} /></span>
                                    </div>
                                    <div className="stat-value">{stats.total}</div>
                                    <div className="stat-label">{t('common.totalMedia')}</div>
                                </div>
                                <div className="stat-card stat-card--video stat-card-clickable" onClick={() => navigate('/library?type=video')}>
                                    <div className="stat-card-top">
                                        <span className="stat-card-icon"><FilmIcon size={18} /></span>
                                    </div>
                                    <div className="stat-value">{stats.video}</div>
                                    <div className="stat-label">{t('common.videos')}</div>
                                </div>
                                <div className="stat-card stat-card--audio stat-card-clickable" onClick={() => navigate('/library?type=audio')}>
                                    <div className="stat-card-top">
                                        <span className="stat-card-icon"><MusicIcon size={18} /></span>
                                    </div>
                                    <div className="stat-value">{stats.audio}</div>
                                    <div className="stat-label">{t('common.audios')}</div>
                                </div>
                                <div className="stat-card stat-card--image stat-card-clickable" onClick={() => navigate('/library?type=image')}>
                                    <div className="stat-card-top">
                                        <span className="stat-card-icon"><ImageIcon size={18} /></span>
                                    </div>
                                    <div className="stat-value">{stats.image}</div>
                                    <div className="stat-label">{t('common.images')}</div>
                                </div>
                                {stats.totalSize != null && (
                                    <div className="stat-card stat-card--teal">
                                        <div className="stat-card-top">
                                            <span className="stat-card-icon">💾</span>
                                        </div>
                                        <div className="stat-value stat-size">{formatFileSize(stats.totalSize)}</div>
                                        <div className="stat-label">{t('dashboard.totalSize')}</div>
                                    </div>
                                )}
                                {data.tags != null && (
                                    <div className="stat-card">
                                        <div className="stat-card-top">
                                            <span className="stat-card-icon">🏷️</span>
                                        </div>
                                        <div className="stat-value">{data.tags}</div>
                                        <div className="stat-label">{t('dashboard.tags')}</div>
                                    </div>
                                )}
                                {data.authors != null && (
                                    <div className="stat-card">
                                        <div className="stat-card-top">
                                            <span className="stat-card-icon">✒️</span>
                                        </div>
                                        <div className="stat-value">{data.authors}</div>
                                        <div className="stat-label">{t('dashboard.authors')}</div>
                                    </div>
                                )}
                                {data.users != null && (
                                    <div className="stat-card">
                                        <div className="stat-card-top">
                                            <span className="stat-card-icon">👥</span>
                                        </div>
                                        <div className="stat-value">{data.users}</div>
                                        <div className="stat-label">{t('dashboard.users')}</div>
                                    </div>
                                )}
                            </div>

                            {totalCount > 0 && (
                                <div className="card media-breakdown">
                                    <div className="media-breakdown-header">
                                        <span>{t('dashboard.breakdown')}</span>
                                        <div className="media-breakdown-legend">
                                            <span className="legend-item">
                                                <span className="legend-dot legend-dot--video" />
                                                {t('common.videos')} {videoPct.toFixed(0)}%
                                            </span>
                                            <span className="legend-item">
                                                <span className="legend-dot legend-dot--audio" />
                                                {t('common.audios')} {audioPct.toFixed(0)}%
                                            </span>
                                            <span className="legend-item">
                                                <span className="legend-dot legend-dot--image" />
                                                {t('common.images')} {imagePct.toFixed(0)}%
                                            </span>
                                        </div>
                                    </div>
                                    <div className="media-breakdown-bar" role="img" aria-label={t('dashboard.breakdown')}>
                                        {videoPct > 0 && <div className="breakdown-seg breakdown-seg--video" style={{ width: `${videoPct}%` }} />}
                                        {audioPct > 0 && <div className="breakdown-seg breakdown-seg--audio" style={{ width: `${audioPct}%` }} />}
                                        {imagePct > 0 && <div className="breakdown-seg breakdown-seg--image" style={{ width: `${imagePct}%` }} />}
                                    </div>
                                </div>
                            )}
                        </>
                    )}

                    {continueItems.length > 0 && (
                        <>
                            <div className="dashboard-section-header">
                                <h2 className="dashboard-recent-title">
                                    <ClockIcon size={18} />
                                    {t('dashboard.continueWatching')}
                                </h2>
                                <button className="btn btn-ghost btn-sm" onClick={clearHistory}>
                                    <TrashIcon size={14} />
                                    {t('dashboard.clearHistory')}
                                </button>
                            </div>
                            <div className="grid grid-2 mb-24">
                                {continueItems.map((item) => {
                                    const pct =
                                        item.duration && item.duration > 0 && item.currentTime > 0
                                            ? Math.round((item.currentTime / item.duration) * 100)
                                            : undefined;
                                    return (
                                        <MediaCard
                                            key={item.id}
                                            media={item}
                                            progressPercent={pct}
                                            onRemove={() => removeHistory(item.id)}
                                            removeTitle={t('dashboard.removeHistoryItem')}
                                        />
                                    );
                                })}
                            </div>
                        </>
                    )}

                    <div className="dashboard-section-header">
                        <h2 className="dashboard-recent-title">{t('dashboard.recent')}</h2>
                        <Link to="/library" className="btn btn-ghost btn-sm">
                            {t('dashboard.viewAll')} →
                        </Link>
                    </div>
                    {recent.length === 0 ? (
                        <div className="card section-card">
                            <p className="muted">{t('dashboard.recentEmpty')}</p>
                        </div>
                    ) : (
                        <div className="grid grid-2">
                            {recent.map((item) => (
                                <MediaCard key={item.id} media={item}>
                                    <TagList
                                        tags={item.tags || []}
                                        onTagClick={(name) => navigate('/library?tags=' + encodeURIComponent(name))}
                                    />
                                </MediaCard>
                            ))}
                        </div>
                    )}
                </>
            )}
        </div>
    );
}
