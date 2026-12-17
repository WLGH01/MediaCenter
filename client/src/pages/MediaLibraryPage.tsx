import { useState, useEffect } from 'react';
import { Link, useSearchParams, useNavigate } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { List, LayoutGrid, Search, SlidersHorizontal, Play, Hash, ArrowUpRight, ArrowDownUp, CheckSquare, Plus } from 'lucide-react';
import { Api } from '../api';
import { useAuthStore } from '../stores/auth';
import { usePlaylistStore } from '../stores/playlist';
import { notify } from '../utils/notify';
import MediaCard from '../components/list/MediaCard';
import Pagination from '../components/list/Pagination';
import LoadingState from '../components/feedback/LoadingState';
import { useCopy, usePrefs, useHistoryItems } from '../cinema';
import type { Media } from '../types';
function useParams() {
    const [p, write] = useSearchParams();
    const get = (key: string) => p.get(key) || '';
    const patch = (fields: Record<string, string>, replace = false) => {
        const next = new URLSearchParams(p);
        next.delete('page');
        for (const [key, v] of Object.entries(fields))
            if (v) next.set(key, v);
            else next.delete(key);
        write(next, { replace, preventScrollReset: !fields.page });
    };
    return { get, patch, page: Math.max(1, Number(get('page')) || 1), clear: () => write({}) };
}
function Index({ kind }: { kind: string }) {
    const { get, patch, page } = useParams();
    const c = useCopy();
    const authors = kind === 'authors';
    const q = { page, limit: 24, search: get('q'), type: 'video', sortBy: get('by') || 'mediaCount' };
    const { data, isFetching } = useQuery({
        queryKey: ['explore', kind, q],
        queryFn: async () => {
            if (authors) {
                const r = await Api.listAuthors(q);
                return { items: r.authors, pages: r.pagination?.totalPages };
            }
            const r = await Api.listTags(q);
            return { items: r.tags, pages: r.pagination?.totalPages };
        }
    });
    return (
        <>
            <div className="tools">
                <label className="field">
                    <Search size={17} />
                    <input placeholder={c('搜索名称或别名', 'Search names or aliases')} value={get('q')} onChange={(e) => patch({ q: e.target.value }, true)} />
                </label>
                <select aria-label={c('排序', 'Sort')} value={q.sortBy} onChange={(e) => patch({ by: e.target.value })}>
                    <option value="mediaCount">{c('视频数量', 'Video count')}</option>
                    <option value="name">{c('名称', 'Name')}</option>
                </select>
            </div>
            {isFetching ? (
                <LoadingState />
            ) : (
                <div className="directory">
                    {data?.items?.map((a) => (
                        <div key={a.id}>
                            <Link to={'/library?' + new URLSearchParams(authors ? { authorId: a.id, creator: a.name } : { tags: a.name })}>
                                <b>{authors ? a.name[0] : <Hash size={19} />}</b>
                                <div>
                                    <strong>{a.name}</strong>
                                    <small>
                                        {a.mediaCount} {c('部视频', 'videos')}
                                    </small>
                                </div>
                            </Link>
                            {authors && (
                                <Link title={c('作者主页', 'Creator profile')} to={'/author/' + a.id}>
                                    <ArrowUpRight size={19} />
                                </Link>
                            )}
                        </div>
                    ))}
                </div>
            )}
            {!isFetching && !data?.items?.length && <p className="blank">{c('没有匹配结果', 'No matches')}</p>}
            <Pagination page={page} totalPages={data?.pages || 1} onPageChange={(n) => patch({ page: String(n) })} />
        </>
    );
}
function Filters() {
    const { get, patch } = useParams(),
        c = useCopy();
    const [name, setName] = useState('');
    const [tag, setTag] = useState('');
    const authors = useQuery({ queryKey: ['creator', name], queryFn: () => Api.listAuthors({ search: name, type: 'video', sortBy: 'mediaCount', limit: 10 }) });
    const tags = useQuery({ queryKey: ['tags', 'filters', tag], queryFn: () => Api.listTags({ search: tag, type: 'video', sortBy: 'mediaCount', limit: 12 }) });
    const op = get('op') === 'or' ? '|' : '&';
    const toggle = (key: string, v: string, sep: string) => {
        const current = get(key).split(sep).filter(Boolean);
        patch({ [key]: (current.includes(v) ? current.filter((x) => x !== v) : [...current, v]).join(sep) });
    };
    return (
        <div className="filters">
            <div>
                <h3>{c('创作者', 'Creators')}</h3>
                <input placeholder={c('搜索作者', 'Find a creator')} value={name} onChange={(e) => setName(e.target.value)} />
                <div className="picks">
                    {authors.data?.authors?.map((a) => (
                        <button key={a.id} aria-pressed={get('authorExpr').split('|').includes(a.name)} onClick={() => toggle('authorExpr', a.name, '|')}>
                            {a.name}
                        </button>
                    ))}
                </div>
                <input placeholder={c('作者表达式，例如 A|B', 'Creator expression, e.g. A|B')} value={get('authorExpr')} onChange={(e) => patch({ authorExpr: e.target.value }, true)} />
            </div>
            <div>
                <h3>
                    {c('标签', 'Tags')}{' '}
                    <button
                        onClick={() =>
                            patch({
                                op: op === '&' ? 'or' : 'and',
                                tags: get('tags')
                                    .split(op)
                                    .join(op === '&' ? '|' : '&')
                            })
                        }
                    >
                        {op === '&' ? 'AND' : 'OR'} ⇄
                    </button>
                </h3>
                <input value={tag} placeholder={c('查找标签', 'Find tags')} onChange={(e) => setTag(e.target.value)} />
                <div className="picks">
                    {tags.data?.tags?.map((t) => (
                        <button key={t.id} aria-pressed={get('tags').split(op).includes(t.name)} onClick={() => toggle('tags', t.name, op)}>
                            {t.name}
                        </button>
                    ))}
                </div>
                <input placeholder="A & (B | C)" value={get('tags')} onChange={(e) => patch({ tags: e.target.value }, true)} />
            </div>
            <div>
                {['Height', 'Duration'].map((key) => (
                    <div key={key}>
                        <h3>{key === 'Height' ? c('分辨率 · 高度 (px)', 'Height (px)') : c('时长 (秒)', 'Duration (s)')}</h3>
                        <div className="range">
                            {['min', 'max'].map((side) => (
                                <input
                                    key={side}
                                    type="number"
                                    min="0"
                                    value={get(side + key)}
                                    placeholder={side === 'min' ? c('最小', 'Min') : c('最大', 'Max')}
                                    onChange={(e) => patch({ [side + key]: e.target.value }, true)}
                                />
                            ))}
                        </div>
                    </div>
                ))}
            </div>
        </div>
    );
}
function Library() {
    const { get, patch, page, clear } = useParams(),
        c = useCopy();
    const mixed = usePrefs((s) => s.mixed),
        user = useAuthStore((s) => s.user);
    const navigate = useNavigate();
    const [more, setMore] = useState(false),
        [batch, setBatch] = useState(false),
        [picks, select] = useState<Media[]>([]);
    const watching = useHistoryItems();
    const [sortBy, sortOrder = 'desc'] = (get('sort') || 'createdAt:desc').split(':');
    const [search, setSearch] = useState(get('search'));
    useEffect(() => setSearch(get('search')), [get('search')]);
    const params = {
        page,
        limit: 24,
        search: get('search'),
        activeOnly: user?.role !== 'admin' || get('deleted') !== '1',
        type: mixed ? get('type') : 'video',
        authorId: get('authorId'),
        uploaderId: get('uploaderId'),
        authorExpr: get('authorExpr'),
        tags: get('tags'),
        sortBy,
        sortOrder,
        hybrid: sortBy === 'relevance',
        minHeight: get('minHeight'),
        maxHeight: get('maxHeight'),
        minDuration: get('minDuration'),
        maxDuration: get('maxDuration')
    };
    const { data, isFetching, isError } = useQuery({ queryKey: ['media', params, user?.id], queryFn: () => Api.listMedia(params), retry: false });
    const cols = useQuery({ queryKey: ['collections', user?.id], queryFn: () => Api.listCollections(), enabled: !!user && batch });
    const list = get('layout') === 'list';
    const play = async (append = false) => {
        const items = batch ? picks : (await notify.run(() => Api.listMedia({ ...params, limit: 0 })))?.items || [];
        if (!items.length) return;
        const state = usePlaylistStore.getState();
        if (append) {
            state.append(items.filter((m) => !state.queue.some((v) => v.id === m.id)));
            notify.success(c('已加入队列', 'Queued'));
        } else {
            state.playAll(items, 0);
            navigate('/view/' + items[0].id);
        }
    };
    return (
        <>
            <form
                className="tools"
                onSubmit={(e) => {
                    e.preventDefault();
                    patch({ search: search.trim() });
                }}
            >
                <label className="field">
                    <Search size={17} />
                    <input type="search" placeholder={c('搜索媒体库，按回车确认', 'Search library, press Enter')} value={search} onChange={(e) => setSearch(e.target.value)} />
                </label>
                {mixed && (
                    <select value={params.type} onChange={(e) => patch({ type: e.target.value })}>
                        <option value="">{c('全部', 'All')}</option>
                        <option value="video">{c('视频', 'Video')}</option>
                        <option value="audio">{c('音频', 'Audio')}</option>
                        <option value="image">{c('图片', 'Images')}</option>
                    </select>
                )}
                <select aria-label={c('排序', 'Sort')} value={sortBy} onChange={(e) => patch({ sort: e.target.value + ':desc', search })}>
                    {Object.entries({
                        createdAt: c('最近入库', 'Recently added'),
                        publishedAt: c('发布时间', 'Published'),
                        duration: c('时长', 'Duration'),
                        progress: c('观看进度', 'Progress'),
                        relevance: c('语义相关度', 'Relevance'),
                        title: c('标题', 'Title'),
                        fileSize: c('大小', 'File size')
                    }).map(([k, v]) => (
                        <option key={k} value={k}>
                            {v}
                        </option>
                    ))}
                </select>
                <button type="button" title={sortOrder} onClick={() => patch({ sort: sortBy + ':' + (sortOrder === 'desc' ? 'asc' : 'desc') })}>
                    <ArrowDownUp size={17} />
                </button>
                <button type="button" aria-expanded={more} onClick={() => setMore(!more)}>
                    <SlidersHorizontal size={17} />
                    {c('筛选', 'Filters')}
                </button>
                <button
                    type="button"
                    onClick={() => {
                        setSearch('');
                        clear();
                        select([]);
                    }}
                >
                    {c('清除', 'Reset')}
                </button>
            </form>
            {more && <Filters />}
            {user?.role === 'admin' && (more || get('deleted') === '1') && (
                <label>
                    <input type="checkbox" checked={get('deleted') === '1'} onChange={(e) => patch({ deleted: e.target.checked ? '1' : '' })} />
                    {c('包含已删除项目', 'Include deleted items')}
                </label>
            )}
            <div className="picks">
                {['authorId', 'tags', 'authorExpr', 'uploaderId', 'minHeight', 'maxHeight', 'minDuration', 'maxDuration']
                    .filter((k) => get(k))
                    .map((k) => (
                        <button key={k} onClick={() => patch({ [k]: '' })}>
                            {k === 'authorId' ? get('creator') || get(k) : get(k)} ×
                        </button>
                    ))}
            </div>
            <div className="tools result">
                <span>
                    {data?.pagination?.total || 0} {c('项', 'items')}
                </span>
                <button title={c('切换布局', 'Layout')} onClick={() => patch({ layout: list ? '' : 'list', page: String(page) })}>
                    {list ? <LayoutGrid size={16} /> : <List size={16} />}
                </button>
                <button
                    aria-pressed={batch}
                    onClick={() => {
                        select([]);
                        setBatch(!batch);
                    }}
                >
                    <CheckSquare size={16} />
                    {batch ? c('取消', 'Cancel') : c('选择', 'Select')}
                </button>
                {batch && (
                    <button onClick={() => select(data?.items || [])}>
                        {c('本页全选', 'Select page')} ({picks.length})
                    </button>
                )}
                {batch && user && (
                    <select
                        disabled={!picks.length}
                        value=""
                        onChange={async (e) => {
                            const r = await notify.run(() =>
                                Api.addMediaToCollection(
                                    e.target.value,
                                    picks.map((m) => m.id)
                                )
                            );
                            if (r) {
                                select([]);
                                notify.success(c('已收藏', 'Saved'));
                            }
                        }}
                    >
                        <option value="" disabled>
                            {c('收藏至', 'Save to')}
                        </option>
                        {cols.data?.collections?.map((x) => (
                            <option value={x.id} key={x.id}>
                                {x.name}
                            </option>
                        ))}
                    </select>
                )}
                <button onClick={() => play(true)} title={c('加入队列', 'Queue')}>
                    <Plus size={16} />
                </button>
                <button className="gold" onClick={() => play()}>
                    <Play size={14} fill="currentColor" />
                    {batch ? c('播放所选', 'Play selected') : c('全部播放', 'Play all')}
                </button>
            </div>
            {isFetching ? (
                <LoadingState />
            ) : !data?.items?.length ? (
                <div className="blank">{isError ? c('请检查筛选表达式或网络连接', 'Check your filters or connection') : c('没有匹配的视频', 'No results')}</div>
            ) : (
                <div className={list ? 'lines' : 'wall'}>
                    {data.items.map((m) => {
                        const h = watching.find((x) => x.id === m.id),
                            selected = picks.some((x) => x.id === m.id);
                        return (
                            <MediaCard
                                key={m.id}
                                media={m}
                                layout={list ? 'list' : 'grid'}
                                selectable={batch}
                                selected={selected}
                                onSelectToggle={() => select(selected ? picks.filter((x) => x.id !== m.id) : [...picks, m])}
                                progressPercent={h && (100 * h.seconds) / (h.duration || Infinity)}
                            />
                        );
                    })}
                </div>
            )}
            <Pagination page={page} totalPages={data?.pagination?.totalPages || 1} onPageChange={(n) => patch({ page: String(n) })} />
        </>
    );
}
export default function Explorer() {
    const c = useCopy(),
        { get } = useParams();
    const kind = get('index');
    return (
        <main>
            <div className="switches">
                {[
                    ['', c('全部作品', 'All titles')],
                    ['authors', c('创作者', 'Creators')],
                    ['tags', c('标签', 'Tags')]
                ].map(([key, title]) => (
                    <Link key={key} className={kind === key ? 'on' : ''} to={key ? '/library?index=' + key : '/library'}>
                        {title}
                    </Link>
                ))}
            </div>
            {kind ? <Index kind={kind} /> : <Library />}
        </main>
    );
}
