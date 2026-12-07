import { useEffect, useState, useCallback, useRef, useMemo } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { Api } from '../api';
import type { Media, Tag } from '../types';
import { notify } from '../utils/notify';
import { useQuery } from '@tanstack/react-query';
import { getTagGroupMap } from '../utils';
import { useAuthStore } from '../stores/auth';
import { usePlaylistStore } from '../stores/playlist';
import TagList from '../components/list/TagList';
import MediaCard from '../components/list/MediaCard';
import Pagination from '../components/list/Pagination';
import LoadingState from '../components/feedback/LoadingState';
import EmptyState from '../components/feedback/EmptyState';
import Modal from '../components/feedback/Modal';
import { showConfirm } from '../components/feedback/ConfirmDialog';
import { CheckIcon, CloseIcon, GridIcon, ListIcon, PlayIcon, QueueAddIcon, SearchIcon, SlidersIcon, TrashIcon } from '../components/base/Icons';

import { HOME_PAGE_SIZE, DEFAULT_SORT_FIELD, DEFAULT_SORT_ORDER, STORAGE_PREFIX, TAG_EXPR_MAX_LENGTH } from '../config';

const SEARCH_DEBOUNCE_MS = 500;
const VIEW_MODE_KEY = STORAGE_PREFIX + 'library_view';

type ExprOp = 'replace' | 'and' | 'or' | 'not';

interface QueryState {
    search: string;
    tagExpr: string;
    authorExpr: string;
    uploaderId: string;
    typeFilter: string;
    sortBy: string;
    sortOrder: string;
    page: number;
}

function parseUrlParams(params: URLSearchParams): QueryState {
    const raw = params.get('sort') || '';
    const [sortField, sortDir] = raw ? raw.split(':') : [];
    return {
        tagExpr: params.get('tags') || '',
        authorExpr: params.get('authorExpr') || '',
        uploaderId: params.get('uploaderId') || '',
        search: params.get('search') || '',
        typeFilter: params.get('type') || '',
        page: parseInt(params.get('page') || '1', 10) || 1,
        sortBy: sortField || DEFAULT_SORT_FIELD,
        sortOrder: sortDir || DEFAULT_SORT_ORDER,
    };
}

function applyParamsToSearchParams(base: URLSearchParams, q: QueryState): URLSearchParams {
    const next = new URLSearchParams(base);
    const setOrDel = (k: string, v: string) => (v ? next.set(k, v) : next.delete(k));
    setOrDel('tags', q.tagExpr);
    setOrDel('authorExpr', q.authorExpr);
    setOrDel('uploaderId', q.uploaderId);
    setOrDel('search', q.search);
    setOrDel('type', q.typeFilter);
    setOrDel('sort', q.sortBy !== DEFAULT_SORT_FIELD || q.sortOrder !== DEFAULT_SORT_ORDER ? `${q.sortBy}:${q.sortOrder}` : '');
    setOrDel('page', q.page > 1 ? String(q.page) : '');
    return next;
}

const STORAGE_KEY = STORAGE_PREFIX + 'home_state';

interface HomeState {
    search: string;
    typeFilter: string;
    tagExpr: string;
    authorExpr: string;
    uploaderId: string;
    sortBy: string;
    sortOrder: string;
    page: number;
}

function loadState(): Partial<HomeState> {
    try {
        const raw = localStorage.getItem(STORAGE_KEY);
        if (raw) return JSON.parse(raw);
    } catch {
        /* ignore */
    }
    return {};
}

function saveState(state: Partial<HomeState>): void {
    try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    } catch {
        /* ignore */
    }
}

/** 格式化标签名以安全写入表达式（含运算符或空格时自动加引号） */
function quoteExprName(name: string): string {
    return /[&|!()\s'"]/.test(name) ? `"${name.replace(/"/g, '\\"')}"` : name;
}

export default function MediaLibraryPage() {
    const navigate = useNavigate();
    const [searchParams, setSearchParams] = useSearchParams();
    const { t } = useTranslation();
    const auth = useAuthStore();
    const playlist = usePlaylistStore();

    const [items, setItems] = useState<Media[]>([]);
    const saved = loadState();
    const urlParsed = parseUrlParams(searchParams);
    const [page, setPage] = useState(urlParsed.page || saved.page || 1);
    const [totalPages, setTotalPages] = useState(1);
    const [totalItems, setTotalItems] = useState(0);
    const [search, setSearch] = useState(urlParsed.search || saved.search || '');
    const [typeFilter, setTypeFilter] = useState(urlParsed.typeFilter || saved.typeFilter || '');
    const [tagExpr, setTagExpr] = useState(urlParsed.tagExpr || saved.tagExpr || '');
    const [authorExpr, setAuthorExpr] = useState(urlParsed.authorExpr || saved.authorExpr || '');
    const [uploaderId, setUploaderId] = useState(urlParsed.uploaderId || saved.uploaderId || '');
    const [sortBy, setSortBy] = useState(urlParsed.sortBy !== DEFAULT_SORT_FIELD ? urlParsed.sortBy : (saved.sortBy || DEFAULT_SORT_FIELD));
    const [sortOrder, setSortOrder] = useState(urlParsed.sortOrder !== DEFAULT_SORT_ORDER ? urlParsed.sortOrder : (saved.sortOrder || DEFAULT_SORT_ORDER));

    const [showAdvanced, setShowAdvanced] = useState(() => Boolean(urlParsed.tagExpr || urlParsed.authorExpr || saved.tagExpr || saved.authorExpr));
    const [exprOp, setExprOp] = useState<ExprOp>('and');
    const [popularTags, setPopularTags] = useState<Tag[]>([]);
    const [viewMode, setViewMode] = useState<'grid' | 'list'>(() => {
        try {
            return localStorage.getItem(VIEW_MODE_KEY) === 'list' ? 'list' : 'grid';
        } catch {
            return 'grid';
        }
    });

    // 批量选择状态
    const [selectMode, setSelectMode] = useState(false);
    const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
    const [batchColModal, setBatchColModal] = useState(false);
    const [collections, setCollections] = useState<{ id: string; name: string; mediaCount: number }[]>([]);
    const [loadingCols, setLoadingCols] = useState(false);

    // 热门标签（展开高级筛选时加载一次）
    useEffect(() => {
        if (!showAdvanced || popularTags.length > 0) return;
        Api.listTags({ limit: 24, sortBy: 'mediaCount', sortOrder: 'desc' })
            .then((res) => setPopularTags(res.tags || []))
            .catch(() => { });
    }, [showAdvanced, popularTags.length]);

    const toggleViewMode = (mode: 'grid' | 'list') => {
        setViewMode(mode);
        try {
            localStorage.setItem(VIEW_MODE_KEY, mode);
        } catch {
            /* ignore */
        }
    };

    const tagGroupMap = useMemo(() => getTagGroupMap(tagExpr), [tagExpr]);

    const { data, isFetching, refetch } = useQuery({
        queryKey: ['media', page, typeFilter, sortBy, sortOrder, uploaderId, auth.isLoggedIn],
        queryFn: () =>
            Api.listMedia({
                page,
                limit: HOME_PAGE_SIZE,
                type: typeFilter || undefined,
                search: search || undefined,
                tags: tagExpr || undefined,
                authorExpr: authorExpr || undefined,
                uploaderId: uploaderId || undefined,
                sortBy,
                sortOrder
            })
    });

    useEffect(() => {
        if (!data) return;
        setItems(data.items || []);
        setTotalPages(data.pagination?.totalPages || 1);
        setTotalItems(data.pagination?.total ?? data.items?.length ?? 0);
    }, [data]);

    useEffect(() => {
        let timer: ReturnType<typeof setTimeout> | null = null;
        const onMediaUpdated = () => {
            if (timer) clearTimeout(timer);
            timer = setTimeout(() => { timer = null; void refetch(); }, 400);
        };
        window.addEventListener('mediacenter:media-updated', onMediaUpdated);
        return () => {
            window.removeEventListener('mediacenter:media-updated', onMediaUpdated);
            if (timer) clearTimeout(timer);
        };
    }, [refetch]);

    const pageRef = useRef(page);
    useEffect(() => { pageRef.current = page; }, [page]);

    const updateQuery = useCallback((patch: Partial<QueryState>) => {
        const merged: QueryState = { ...parseUrlParams(searchParams), ...patch };
        const next = applyParamsToSearchParams(searchParams, merged);
        if (next.toString() !== searchParams.toString()) {
            setSearchParams(next, { replace: false });
        }
    }, [searchParams, setSearchParams]);

    const urlInitialized = useRef(false);
    useEffect(() => {
        if (urlInitialized.current) return;
        urlInitialized.current = true;
        const next = applyParamsToSearchParams(searchParams, {
            search, tagExpr, authorExpr, uploaderId, typeFilter, sortBy, sortOrder, page
        });
        if (next.toString() !== searchParams.toString()) {
            setSearchParams(next, { replace: true });
        }
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    const skipUrlSync = useRef(true);
    useEffect(() => {
        if (skipUrlSync.current) { skipUrlSync.current = false; return; }
        const p = parseUrlParams(searchParams);
        setSearch(p.search);
        setTypeFilter(p.typeFilter);
        setTagExpr(p.tagExpr);
        setAuthorExpr(p.authorExpr);
        setUploaderId(p.uploaderId);
        setSortBy(p.sortBy);
        setSortOrder(p.sortOrder);
        setPage(p.page);
        if (p.tagExpr || p.authorExpr) setShowAdvanced(true);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [searchParams]);

    const searchTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
    const firstTextRun = useRef(true);
    useEffect(() => {
        if (firstTextRun.current) { firstTextRun.current = false; return; }
        if (searchTimerRef.current) clearTimeout(searchTimerRef.current);
        searchTimerRef.current = setTimeout(() => {
            searchTimerRef.current = null;
            if (pageRef.current !== 1) setPage(1);
            else void refetch();
        }, SEARCH_DEBOUNCE_MS);
        return () => {
            if (searchTimerRef.current) { clearTimeout(searchTimerRef.current); searchTimerRef.current = null; }
        };
    }, [search, tagExpr, authorExpr]);

    const doSearch = useCallback(() => {
        if (searchTimerRef.current) { clearTimeout(searchTimerRef.current); searchTimerRef.current = null; }
        if (pageRef.current !== 1) setPage(1);
        else void refetch();
    }, [refetch]);

    useEffect(() => {
        saveState({
            search,
            typeFilter,
            tagExpr,
            authorExpr,
            uploaderId,
            sortBy,
            sortOrder,
            page
        });
    }, [search, typeFilter, tagExpr, authorExpr, uploaderId, sortBy, sortOrder, page]);

    const goPage = (p: number) => {
        setPage(p);
        updateQuery({ page: p });
    };

    const changeSort = (field: string) => {
        const defaultDir = field === 'title' ? 'asc' : 'desc';
        const newOrder = sortBy === field ? (sortOrder === 'asc' ? 'desc' : 'asc') : defaultDir;
        setSortBy(field);
        setSortOrder(newOrder);
        setPage(1);
        updateQuery({ sortBy: field, sortOrder: newOrder, page: 1 });
    };

    const resetAllFilters = () => {
        setSearch('');
        setTypeFilter('');
        setTagExpr('');
        setAuthorExpr('');
        setUploaderId('');
        setPage(1);
        updateQuery({ search: '', typeFilter: '', tagExpr: '', authorExpr: '', uploaderId: '', page: 1 });
    };

    const handleQuickTagClick = (rawName: string) => {
        const term = quoteExprName(rawName);
        const cur = tagExpr.trim();
        let nextExpr = term;
        if (exprOp === 'replace' || !cur) {
            nextExpr = exprOp === 'not' ? `!${term}` : term;
        } else if (exprOp === 'and') {
            nextExpr = `${cur}&${term}`;
        } else if (exprOp === 'or') {
            nextExpr = `${cur}|${term}`;
        } else {
            nextExpr = `${cur}&!${term}`;
        }
        if (nextExpr.length > TAG_EXPR_MAX_LENGTH) return;
        setTagExpr(nextExpr);
        setPage(1);
        updateQuery({ tagExpr: nextExpr, page: 1 });
    };

    const sortLabel = (field: string) => (sortBy !== field ? '' : sortOrder === 'asc' ? t('library.sortAsc') : t('library.sortDesc'));

    const playAll = async (appendOnly = false) => {
        const res = await notify.run(() =>
            Api.listMedia({
                limit: 0,
                type: typeFilter || undefined,
                search: search || undefined,
                tags: tagExpr || undefined,
                authorExpr: authorExpr || undefined,
                uploaderId: uploaderId || undefined,
                sortBy,
                sortOrder
            })
        );
        if (!res) return;
        const allItems = res.items || [];
        if (allItems.length === 0) return;
        if (appendOnly) {
            const existing = new Set(playlist.queue.map((m) => m.id));
            const fresh = allItems.filter((m) => !existing.has(m.id));
            if (fresh.length === 0) {
                notify.info(t('view.alreadyInQueue'));
                return;
            }
            playlist.append(fresh);
            if (playlist.currentIndex < 0) {
                usePlaylistStore.setState({ currentIndex: 0 });
            }
            notify.success(t('library.appendedToQueue', { count: fresh.length }));
            return;
        }
        playlist.playAll(allItems, 0);
        navigate('/view/' + allItems[0].id);
    };

    // 批量选择交互
    const toggleSelectId = (id: string) => {
        setSelectedIds((prev) => {
            const next = new Set(prev);
            if (next.has(id)) next.delete(id);
            else next.add(id);
            return next;
        });
    };

    const selectAllOnPage = () => {
        const pageIds = items.map((m) => m.id);
        const allSelected = pageIds.length > 0 && pageIds.every((id) => selectedIds.has(id));
        if (allSelected) {
            setSelectedIds((prev) => {
                const next = new Set(prev);
                for (const id of pageIds) next.delete(id);
                return next;
            });
        } else {
            setSelectedIds((prev) => {
                const next = new Set(prev);
                for (const id of pageIds) next.add(id);
                return next;
            });
        }
    };

    const selectedMediaList = useMemo(() => items.filter((m) => selectedIds.has(m.id)), [items, selectedIds]);

    const handleBatchPlay = () => {
        if (selectedMediaList.length === 0) return;
        playlist.playAll(selectedMediaList, 0);
        navigate('/view/' + selectedMediaList[0].id);
    };

    const handleBatchQueue = () => {
        if (selectedMediaList.length === 0) return;
        const existing = new Set(playlist.queue.map((m) => m.id));
        const fresh = selectedMediaList.filter((m) => !existing.has(m.id));
        if (fresh.length === 0) {
            notify.info(t('view.alreadyInQueue'));
            return;
        }
        playlist.append(fresh);
        if (playlist.currentIndex < 0) {
            usePlaylistStore.setState({ currentIndex: 0 });
        }
        notify.success(t('library.appendedToQueue', { count: fresh.length }));
    };

    const openBatchCollectionModal = async () => {
        if (!auth.isLoggedIn) {
            notify.error(t('auth.loginRequired'));
            return;
        }
        setBatchColModal(true);
        setLoadingCols(true);
        try {
            const res = await Api.listCollections();
            setCollections(res.collections || []);
        } catch (err) {
            notify.error(err);
        } finally {
            setLoadingCols(false);
        }
    };

    const handleBatchAddToCollection = async (collectionId: string) => {
        const ids = Array.from(selectedIds);
        if (ids.length === 0) return;
        const res = await notify.promise(Api.addMediaToCollection(collectionId, ids), {
            loading: t('collections.favoriting'),
            success: (d) => t('library.batchAddedCol', { count: d.added })
        });
        if (res) {
            setBatchColModal(false);
        }
    };

    const handleBatchDelete = () => {
        const ids = Array.from(selectedIds);
        if (ids.length === 0) return;
        showConfirm({
            message: t('library.confirmBatchDelete', { count: ids.length }),
            danger: true,
            confirmText: t('common.confirm'),
            cancelText: t('common.cancel'),
            onConfirm: async () => {
                const res = await notify.promise(Api.batchDeleteMedia({ ids }), {
                    loading: t('common.deleting'),
                    success: (d) => t('library.batchDeleted', { count: d.count })
                });
                if (res) {
                    setSelectedIds(new Set());
                    setSelectMode(false);
                    void refetch();
                }
            }
        });
    };

    const advancedCount = (tagExpr ? 1 : 0) + (authorExpr ? 1 : 0);
    const hasActiveFilters = Boolean(search || typeFilter || tagExpr || authorExpr || uploaderId);
    const allPageSelected = items.length > 0 && items.every((m) => selectedIds.has(m.id));

    return (
        <div>
            <div className="page-header">
                <div>
                    <h1>{t('library.title')}</h1>
                    <p>{t('library.browseHint')}</p>
                </div>
                <div className="flex-gap-8 flex-wrap">
                    {items.length > 0 && (
                        <>
                            <button className="btn btn-secondary" onClick={() => playAll(true)}>
                                <QueueAddIcon size={16} />
                                {t('library.appendToQueue')}
                            </button>
                            <button className="btn btn-primary" onClick={() => playAll(false)}>
                                <PlayIcon size={16} />
                                {t('library.playAll')}
                            </button>
                        </>
                    )}
                </div>
            </div>

            {/* 筛选主卡片 */}
            <div className="card section-card library-filter-card">
                <div className="library-search-row">
                    <div className="search-input-wrap">
                        <span className="search-input-icon"><SearchIcon size={16} /></span>
                        <input
                            className="form-input"
                            placeholder={t('library.searchPlaceholder')}
                            value={search}
                            onChange={(e) => {
                                setSearch(e.target.value);
                                updateQuery({ search: e.target.value });
                            }}
                            onKeyUp={(e) => {
                                if (e.key === 'Enter') doSearch();
                            }}
                        />
                        {search && (
                            <button
                                type="button"
                                className="search-clear-btn"
                                onClick={() => {
                                    setSearch('');
                                    updateQuery({ search: '', page: 1 });
                                    doSearch();
                                }}
                                aria-label={t('common.clear')}
                            >
                                <CloseIcon size={14} />
                            </button>
                        )}
                    </div>

                    {/* 分段类型筛选胶囊 */}
                    <div className="type-pills" role="tablist" aria-label={t('library.allTypes')}>
                        {[
                            { value: '', label: t('library.allTypes') },
                            { value: 'video', label: t('library.video') },
                            { value: 'audio', label: t('library.audio') },
                            { value: 'image', label: t('library.image') },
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
                                    updateQuery({ typeFilter: opt.value, page: 1 });
                                }}
                            >
                                {opt.label}
                            </button>
                        ))}
                    </div>

                    <button
                        type="button"
                        className={`btn ${showAdvanced ? 'btn-primary' : 'btn-secondary'}`}
                        onClick={() => setShowAdvanced((v) => !v)}
                        title={t('library.advancedFilters')}
                    >
                        <SlidersIcon size={15} />
                        {t('library.advancedFilters')}
                        {advancedCount > 0 && <span className="filter-toggle-badge">{advancedCount}</span>}
                    </button>

                    <button type="button" className="btn btn-primary" onClick={doSearch}>
                        {t('common.search')}
                    </button>
                </div>

                {/* 可折叠高级筛选抽屉 */}
                {showAdvanced && (
                    <div className="filter-drawer">
                        <div className="filter-expr-grid">
                            <div className="filter-field">
                                <div className="filter-field-label">
                                    <span>{t('library.tagExprLabel')}</span>
                                    <span className="text-muted text-xs">{t('library.exprSyntaxHint')}</span>
                                </div>
                                <div className="filter-field-row">
                                    <input
                                        className="form-input"
                                        placeholder={t('library.tagExprPlaceholder')}
                                        maxLength={TAG_EXPR_MAX_LENGTH}
                                        value={tagExpr}
                                        onChange={(e) => {
                                            setTagExpr(e.target.value);
                                            updateQuery({ tagExpr: e.target.value });
                                        }}
                                        onKeyUp={(e) => {
                                            if (e.key === 'Enter') doSearch();
                                        }}
                                    />
                                    {tagExpr && (
                                        <button
                                            type="button"
                                            className="btn btn-secondary btn-sm"
                                            onClick={() => {
                                                setTagExpr('');
                                                updateQuery({ tagExpr: '' });
                                                doSearch();
                                            }}
                                        >
                                            {t('common.clear')}
                                        </button>
                                    )}
                                </div>
                            </div>

                            <div className="filter-field">
                                <div className="filter-field-label">
                                    <span>{t('library.authorExprLabel')}</span>
                                    <span className="text-muted text-xs">{t('library.exprSyntaxHint')}</span>
                                </div>
                                <div className="filter-field-row">
                                    <input
                                        className="form-input"
                                        placeholder={t('library.authorExprPlaceholder')}
                                        maxLength={TAG_EXPR_MAX_LENGTH}
                                        value={authorExpr}
                                        onChange={(e) => {
                                            setAuthorExpr(e.target.value);
                                            updateQuery({ authorExpr: e.target.value });
                                        }}
                                        onKeyUp={(e) => {
                                            if (e.key === 'Enter') doSearch();
                                        }}
                                    />
                                    {authorExpr && (
                                        <button
                                            type="button"
                                            className="btn btn-secondary btn-sm"
                                            onClick={() => {
                                                setAuthorExpr('');
                                                updateQuery({ authorExpr: '' });
                                                doSearch();
                                            }}
                                        >
                                            {t('common.clear')}
                                        </button>
                                    )}
                                </div>
                            </div>
                        </div>

                        {popularTags.length > 0 && (
                            <div className="quick-tags-section">
                                <div className="quick-tags-header">
                                    <span className="quick-tags-title">{t('library.popularTags')}</span>
                                    <div className="expr-op-pills" role="group" aria-label={t('library.tagClickMode')}>
                                        {(
                                            [
                                                { op: 'replace', label: t('library.opReplace') },
                                                { op: 'and', label: t('library.opAnd') },
                                                { op: 'or', label: t('library.opOr') },
                                                { op: 'not', label: t('library.opNot') }
                                            ] as const
                                        ).map((mode) => (
                                            <button
                                                key={mode.op}
                                                type="button"
                                                className={`expr-op-pill${exprOp === mode.op ? ' active' : ''}`}
                                                onClick={() => setExprOp(mode.op)}
                                            >
                                                {mode.label}
                                            </button>
                                        ))}
                                    </div>
                                </div>
                                <div className="quick-tags-list">
                                    {popularTags.map((tag) => {
                                        const isHighlighted = tagGroupMap[tag.name] !== undefined;
                                        return (
                                            <button
                                                key={tag.id}
                                                type="button"
                                                className={`quick-tag-chip${isHighlighted ? ' active' : ''}`}
                                                onClick={() => handleQuickTagClick(tag.name)}
                                            >
                                                <span>#{tag.name}</span>
                                                {tag.mediaCount != null && (
                                                    <span className="quick-tag-chip-count">{tag.mediaCount}</span>
                                                )}
                                            </button>
                                        );
                                    })}
                                </div>
                            </div>
                        )}
                    </div>
                )}

                {hasActiveFilters && (
                    <div className="active-filters-bar">
                        {search && (
                            <span className="filter-chip">
                                {t('common.search')}: {search}
                                <button type="button" onClick={() => { setSearch(''); updateQuery({ search: '', page: 1 }); doSearch(); }} aria-label={t('common.clear')}>
                                    <CloseIcon size={12} />
                                </button>
                            </span>
                        )}
                        {typeFilter && (
                            <span className="filter-chip">
                                {t(`library.${typeFilter}`)}
                                <button type="button" onClick={() => { setTypeFilter(''); setPage(1); updateQuery({ typeFilter: '', page: 1 }); }} aria-label={t('common.clear')}>
                                    <CloseIcon size={12} />
                                </button>
                            </span>
                        )}
                        {tagExpr && (
                            <span className="filter-chip">
                                #{tagExpr}
                                <button type="button" onClick={() => { setTagExpr(''); updateQuery({ tagExpr: '', page: 1 }); doSearch(); }} aria-label={t('common.clear')}>
                                    <CloseIcon size={12} />
                                </button>
                            </span>
                        )}
                        {authorExpr && (
                            <span className="filter-chip">
                                @{authorExpr}
                                <button type="button" onClick={() => { setAuthorExpr(''); updateQuery({ authorExpr: '', page: 1 }); doSearch(); }} aria-label={t('common.clear')}>
                                    <CloseIcon size={12} />
                                </button>
                            </span>
                        )}
                        {uploaderId && (
                            <span className="filter-chip">
                                {t('meta.uploaderLabel')}: {uploaderId.slice(0, 8)}
                                <button type="button" onClick={() => { setUploaderId(''); setPage(1); updateQuery({ uploaderId: '', page: 1 }); }} aria-label={t('common.clear')}>
                                    <CloseIcon size={12} />
                                </button>
                            </span>
                        )}
                        <button type="button" className="btn btn-ghost btn-sm" onClick={resetAllFilters}>
                            {t('library.resetFilters')}
                        </button>
                    </div>
                )}
            </div>

            {/* 工具栏：结果统计 + 批量选择 + 排序 + 视图切换 */}
            <div className="library-toolbar">
                <div className="library-toolbar-left">
                    <span className="library-result-count">{t('library.totalResult', { count: totalItems })}</span>
                    {items.length > 0 && (
                        <>
                            <button
                                type="button"
                                className={`btn btn-sm ${selectMode ? 'btn-primary' : 'btn-secondary'}`}
                                onClick={() => {
                                    setSelectMode((v) => !v);
                                    if (selectMode) setSelectedIds(new Set());
                                }}
                            >
                                <CheckIcon size={14} />
                                {selectMode ? t('library.exitSelect') : t('library.batchSelect')}
                            </button>
                            {selectMode && (
                                <button type="button" className="btn btn-ghost btn-sm" onClick={selectAllOnPage}>
                                    {allPageSelected ? t('library.unselectPage') : t('library.selectPage')}
                                </button>
                            )}
                        </>
                    )}
                </div>

                <div className="library-toolbar-right">
                    <span className="sort-label">{t('library.sortLabel')}</span>
                    <div className="sort-group">
                        {[
                            { key: 'createdAt' as const, label: t('library.sortByDate') },
                            { key: 'title' as const, label: t('library.sortByTitle') },
                            { key: 'fileSize' as const, label: t('library.sortBySize') },
                            { key: 'mimeType' as const, label: t('library.sortByType') },
                            { key: 'relevance' as const, label: t('library.sortByRelevance') }
                        ].map((s) => (
                            <button
                                key={s.key}
                                type="button"
                                className={`btn btn-ghost ${sortBy === s.key ? 'active' : ''}`}
                                onClick={() => changeSort(s.key)}
                            >
                                {s.label}
                                {sortLabel(s.key)}
                            </button>
                        ))}
                    </div>

                    <div className="view-toggle-group" role="group" aria-label={t('library.viewMode')}>
                        <button
                            type="button"
                            className={`view-toggle-btn${viewMode === 'grid' ? ' active' : ''}`}
                            onClick={() => toggleViewMode('grid')}
                            title={t('library.gridView')}
                            aria-label={t('library.gridView')}
                        >
                            <GridIcon size={15} />
                        </button>
                        <button
                            type="button"
                            className={`view-toggle-btn${viewMode === 'list' ? ' active' : ''}`}
                            onClick={() => toggleViewMode('list')}
                            title={t('library.listView')}
                            aria-label={t('library.listView')}
                        >
                            <ListIcon size={15} />
                        </button>
                    </div>
                </div>
            </div>

            {isFetching && items.length === 0 ? (
                <LoadingState />
            ) : items.length === 0 ? (
                <EmptyState
                    title={t('library.noMedia')}
                    description={t('library.noMediaHint')}
                />
            ) : (
                <>
                    <div className={`${viewMode === 'list' ? 'grid-list' : 'grid grid-2'}${isFetching ? ' grid-loading' : ''}`}>
                        {items.map((item) => (
                            <MediaCard
                                key={item.id}
                                media={item}
                                layout={viewMode}
                                selectable={selectMode}
                                selected={selectedIds.has(item.id)}
                                onSelectToggle={toggleSelectId}
                            >
                                <TagList
                                    tags={item.tags || []}
                                    tagExpr={tagExpr}
                                    onTagClick={(name) => {
                                        const next = applyParamsToSearchParams(
                                            searchParams,
                                            { ...parseUrlParams(searchParams), tagExpr: name, page: 1 }
                                        );
                                        navigate({ pathname: '/library', search: next.toString() });
                                    }}
                                />
                            </MediaCard>
                        ))}
                    </div>

                    <Pagination page={page} totalPages={totalPages} onPageChange={goPage} />
                </>
            )}

            {/* 批量操作悬浮栏 */}
            {selectMode && selectedIds.size > 0 && (
                <div className="batch-action-bar">
                    <div className="batch-action-summary">
                        <span>{t('library.selectedCount', { count: selectedIds.size })}</span>
                        <button type="button" className="btn btn-ghost btn-sm" onClick={() => setSelectedIds(new Set())}>
                            {t('common.clear')}
                        </button>
                    </div>
                    <div className="batch-action-buttons">
                        <button type="button" className="btn btn-primary btn-sm" onClick={handleBatchPlay}>
                            <PlayIcon size={14} />
                            {t('library.playSelected')}
                        </button>
                        <button type="button" className="btn btn-secondary btn-sm" onClick={handleBatchQueue}>
                            <QueueAddIcon size={14} />
                            {t('library.appendToQueue')}
                        </button>
                        {auth.isLoggedIn && (
                            <button type="button" className="btn btn-secondary btn-sm" onClick={openBatchCollectionModal}>
                                ★ {t('library.batchFavorite')}
                            </button>
                        )}
                        {auth.isAdmin && (
                            <button type="button" className="btn btn-danger btn-sm" onClick={handleBatchDelete}>
                                <TrashIcon size={14} />
                                {t('common.delete')}
                            </button>
                        )}
                    </div>
                </div>
            )}

            {/* 批量加入收藏夹弹窗 */}
            <Modal open={batchColModal} title={t('collections.modalTitle')} onClose={() => setBatchColModal(false)} footer={null}>
                {loadingCols ? (
                    <p className="text-muted">{t('common.loading')}</p>
                ) : collections.length === 0 ? (
                    <p className="text-muted">{t('collections.emptyTitle')}</p>
                ) : (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: '8px', maxHeight: '320px', overflowY: 'auto' }}>
                        {collections.map((c) => (
                            <button
                                key={c.id}
                                type="button"
                                className="btn btn-secondary"
                                style={{ justifyContent: 'space-between' }}
                                onClick={() => void handleBatchAddToCollection(c.id)}
                            >
                                <span>{c.name}</span>
                                <span className="text-xs text-muted">{t('collections.mediaCount', { count: c.mediaCount })}</span>
                            </button>
                        ))}
                    </div>
                )}
            </Modal>
        </div>
    );
}
