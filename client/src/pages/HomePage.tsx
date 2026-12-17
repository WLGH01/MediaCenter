import { createPortal } from 'react-dom';
import { useState, useEffect } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { ChevronLeft, ChevronRight, Play, Info, Film, Clock3 } from 'lucide-react';
import { Api, resolveApiUrl } from '../api';
import { obtainThumbnailUrl } from '../utils/thumbnails';
import { formatDuration } from '../utils';
import MediaCard from '../components/list/MediaCard';
import { useAuthStore } from '../stores/auth';
import { useCopy, useHistoryItems, usePrefs, quality } from '../cinema';
import Shelf from './Shelf';
import LoadingState from '../components/feedback/LoadingState';
import type { Media } from '../types';
function Feature({ film }: { film: Media }) {
    const c = useCopy();
    const [art, setArt] = useState(resolveApiUrl(film.thumbUrl));
    useEffect(() => {
        if (!art && film.streamUrl) void obtainThumbnailUrl(film.id, resolveApiUrl(film.streamUrl)).then((url) => url && setArt(url));
    }, [film.id, art]);
    const [details, setDetails] = useState(false);
    return (
        <>
            {art && <img className="backdrop" src={art} onError={() => setArt('')} alt="" />}
            <div className="feature-copy">
                <div className="eyebrow">
                    <Film size={16} />
                    {c('今日放映', 'SPOTLIGHT')}
                </div>
                <h1>{film.title}</h1>
                <div className="film-line">
                    {film.authorName && <Link to={'/author/' + film.authorId}>{film.authorName}</Link>}
                    {!!film.duration && (
                        <span>
                            <Clock3 size={14} />
                            {formatDuration(film.duration)}
                        </span>
                    )}
                    {film.height && <b>{quality(film.height)}</b>}
                    {film.tags?.slice(0, 3).map((t) => (
                        <Link key={t.id} to={'/library?tags=' + encodeURIComponent(t.name)}>
                            {t.name}
                        </Link>
                    ))}
                </div>
                <div className="feature-actions">
                    <Link className="gold" to={'/view/' + film.id}>
                        <Play fill="currentColor" size={17} />
                        {c('立即播放', 'Play now')}
                    </Link>
                    <button onClick={() => setDetails(true)}>
                        <Info size={18} />
                        {c('影片详情', 'Details')}
                    </button>
                </div>
            </div>
            {details &&
                createPortal(
                    <div className="cinema">
                        <Details film={film} close={() => setDetails(false)} />
                    </div>,
                    document.body
                )}
        </>
    );
}
import Modal from '../components/feedback/Modal';
function Details({ film, close }: { film: Media; close: () => void }) {
    const c = useCopy();
    const { data } = useQuery({ queryKey: ['film', film.id], queryFn: () => Api.getMedia(film.id) });
    return (
        <Modal
            open
            title={film.title}
            onClose={close}
            footer={
                <Link className="gold" to={'/view/' + film.id}>
                    {c('播放', 'Play')}
                </Link>
            }
        >
            <p>{data?.media.description || film.fileName || film.title}</p>
            <p>
                {film.authorName} · {new Date(film.createdAt).toLocaleDateString()} · {film.mimeType}
            </p>
        </Modal>
    );
}
export default function Front() {
    const c = useCopy(),
        user = useAuthStore((s) => s.user),
        mixed = usePrefs((s) => s.mixed);
    const watching = useHistoryItems();
    const [i, set] = useState(0);
    const { data, isLoading, isError, refetch } = useQuery({
        queryKey: ['media', 'home', user?.id, mixed],
        queryFn: () => Api.listMedia({ type: mixed ? undefined : 'video', activeOnly: true, limit: 32 })
    });
    const items = data?.items || [];
    const featured = items.filter((m) => m.mimeType.startsWith('video/')).slice(0, 5);
    const index = i % Math.max(1, featured.length);
    const film = featured[index];
    const related = useQuery({
        queryKey: ['media', 'related', user?.id, film?.authorId],
        queryFn: () => Api.listMedia({ type: 'video', authorId: film.authorId!, activeOnly: true, limit: 12 }),
        enabled: !!film?.authorId
    });
    if (!navigator.onLine && !data)
        return (
            <div className="blank">
                <h2>{c('当前离线', 'Currently offline')}</h2>
                <p>{c('连接媒体服务器后即可继续播放。', 'Reconnect to the media server to play.')}</p>
                <button className="gold" onClick={() => location.reload()}>
                    {c('重试连接', 'Retry')}
                </button>
            </div>
        );
    if (isLoading) return <LoadingState />;
    if (isError)
        return (
            <div className="blank">
                <button className="gold" onClick={() => refetch()}>
                    {c('重新加载', 'Retry')}
                </button>
            </div>
        );
    return (
        <main>
            <section className="feature">
                {film ? (
                    <>
                        <Feature key={film.id} film={film} />
                        {featured.length > 1 && (
                            <div className="feature-nav">
                                <button aria-label={c('上一部', 'Previous')} onClick={() => set(index + featured.length - 1)}>
                                    <ChevronLeft />
                                </button>
                                {featured.map((f, j) => (
                                    <button key={f.id} title={f.title} className={index === j ? 'dot on' : 'dot'} onClick={() => set(j)} />
                                ))}
                                <button aria-label={c('下一部', 'Next')} onClick={() => set(index + 1)}>
                                    <ChevronRight />
                                </button>
                            </div>
                        )}
                    </>
                ) : (
                    <div className="feature-copy">
                        <div className="eyebrow">
                            <Film size={18} />
                            MediaCenter
                        </div>
                        <h1>{c('私人放映厅', 'Your cinema')}</h1>
                        <p>{c('视频入库后，封面和播放进度会显示在这里。', 'Add videos to see your artwork and playback progress here.')}</p>
                        <div className="feature-actions">
                            <Link className="gold" to={user ? '/upload' : '/library'}>
                                {user ? c('上传视频', 'Upload video') : c('浏览媒体库', 'Explore')}
                            </Link>
                        </div>
                    </div>
                )}
            </section>
            {watching.length > 0 && (
                <Shelf title={c('继续观看', 'Continue watching')} to="/history">
                    {watching.map((m) => (
                        <MediaCard key={m.id} media={m} progressPercent={(100 * m.seconds) / (m.duration || Infinity)} />
                    ))}
                </Shelf>
            )}
            {!!items.length && (
                <Shelf title={c('最近入库', 'Recently added')} to="/library">
                    {items.map((m) => (
                        <MediaCard key={m.id} media={m} />
                    ))}
                </Shelf>
            )}
            {film?.authorId && (related.data?.items?.length || 0) > 1 && (
                <Shelf title={film.authorName || c('同一创作者', 'Same creator')} to={'/author/' + film.authorId}>
                    {related.data?.items
                        ?.filter((m) => m.id !== film.id)
                        .map((m) => (
                            <MediaCard key={m.id} media={m} />
                        ))}
                </Shelf>
            )}
        </main>
    );
}
