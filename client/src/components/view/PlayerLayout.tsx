import { useQuery } from '@tanstack/react-query';
import { Api } from '../../api';
import { useCopy } from '../../cinema';
import MediaCard from '../list/MediaCard';
import Shelf from '../../pages/Shelf';
import { useEffect, type ReactNode } from 'react';
import type { Media } from '../../types';
import { usePlaylistStore } from '../../stores/playlist';
import { usePlayerSettings } from '../../stores/playerSettings';
import { usePlaybackHistory } from '../../stores/playbackHistory';
import { useTranslation } from 'react-i18next';
import PlayerControls from './PlayerControls';
import PlayerInfo from './PlayerInfo';
import MediaActions from './MediaActions';
import PlaylistSidebar from './PlaylistSidebar';

interface PlayerLayoutProps {
    media: Media;
    /** 媒体元素（video / audio / image） */
    children: ReactNode;
    /** 给 PlayerControls 的倒计时（仅图片） */
    countdown?: number;
    /** 给 PlayerInfo 的额外 meta 插槽 */
    metaExtra?: React.ReactNode;
    /** 操作卡片底部的额外按钮（设为 null 可隐藏自动播放开关） */
    actionsExtra?: React.ReactNode;
    /** 媒体区域容器 className */
    mediaWrapperClass?: string;
    /** 媒体区域容器额外样式 */
    mediaWrapperStyle?: React.CSSProperties;
}

export default function PlayerLayout({ media, children, countdown = 0, metaExtra, actionsExtra, mediaWrapperClass = 'player-wrapper', mediaWrapperStyle }: PlayerLayoutProps) {
    const { t } = useTranslation();
    const c = useCopy();
    const authorId = media.author?.id || media.authorId || undefined;
    const related = useQuery({
        queryKey: ['media', 'similar', media.id],
        queryFn: async () => {
            const same = authorId ? (await Api.listMedia({ type: 'video', authorId, activeOnly: true, limit: 10 })).items || [] : [];
            const other = (await Api.listMedia({ type: 'video', activeOnly: true, search: media.title, hybrid: true, sortBy: 'relevance', limit: 10 })).items || [];
            return [...new Map([...same, ...other].map((v) => [v.id, v])).values()].filter((v) => v.id !== media.id);
        },
        enabled: media.mimeType.startsWith('video/') && !usePlayerSettings.getState().theaterMode,
        meta: { silent: true }
    });
    const playlist = usePlaylistStore();
    const playerSettings = usePlayerSettings();
    const autoPlayVideo = playerSettings.autoPlayVideo;
    const theaterMode = playerSettings.theaterMode;

    // 记录访问历史（用于首页「继续观看」与命令面板最近浏览）
    useEffect(() => {
        usePlaybackHistory.getState().recordVisit(media);
    }, [media]);

    return (
        <div className={`player-page${theaterMode ? ' theater-mode' : ''}`}>
            <div className={mediaWrapperClass} style={mediaWrapperStyle}>
                {children}
            </div>
            <div className="player-below">
                <div className="player-main">
                    <PlayerControls media={media} countdown={countdown} />
                    <PlayerInfo media={media} metaExtra={metaExtra} />
                    <div className="actions-card">
                        <div className="actions-group">
                            <MediaActions media={media} />
                        </div>
                        {actionsExtra !== null && (
                            <div className="actions-group">
                                {actionsExtra}
                                <button
                                    className={`btn btn-sm ${autoPlayVideo ? 'btn-primary' : 'btn-secondary'}`}
                                    onClick={() => usePlayerSettings.getState().setAutoPlayVideo(!autoPlayVideo)}
                                >
                                    {autoPlayVideo ? t('view.autoPlay') : t('view.manualPlay')}
                                </button>
                            </div>
                        )}
                    </div>
                </div>
                {playlist.queue.length > 1 && <PlaylistSidebar media={media} />}
            </div>
            {!theaterMode && !!related.data?.length && (
                <Shelf title={c('相关推荐', 'More like this')}>
                    {related.data.map((m) => (
                        <MediaCard key={m.id} media={m} />
                    ))}
                </Shelf>
            )}
        </div>
    );
}
