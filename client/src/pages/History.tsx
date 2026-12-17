import { useCopy, useHistoryItems } from '../cinema';
import MediaCard from '../components/list/MediaCard';
import { Link } from 'react-router-dom';
export default function History() {
    const c = useCopy(),
        items = useHistoryItems(true);
    return (
        <main>
            <h1>{c('观看历史', 'Watch history')}</h1>
            {items.length ? (
                <div className="wall">
                    {items.map((m) => (
                        <MediaCard key={m.id} media={m} progressPercent={(100 * m.seconds) / (m.duration || Infinity)} />
                    ))}
                </div>
            ) : (
                <div className="blank">
                    <p>{c('还没有观看记录', 'No viewing history yet')}</p>
                    <Link className="gold" to="/library">
                        {c('浏览媒体库', 'Explore')}
                    </Link>
                </div>
            )}
        </main>
    );
}
