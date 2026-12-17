import { usePrefs } from '../../cinema';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { Api } from '../../api';
import type { Media } from '../../types';
import { useAuthStore } from '../../stores/auth';
import { useThemeStore } from '../../stores/theme';
import { usePlaybackHistory } from '../../stores/playbackHistory';
import { changeLanguage } from '../../i18n';
import { formatDuration, formatFileSize, getMediaIcon } from '../../utils';
import { SearchIcon } from '../base/Icons';

export const OPEN_COMMAND_PALETTE_EVENT = 'mediacenter:open-command-palette';

interface CommandAction {
    id: string;
    icon: string;
    label: string;
    hint?: string;
    run: () => void;
}

export default function CommandPalette() {
    const { t, i18n } = useTranslation();
    const navigate = useNavigate();
    const isLoggedIn = useAuthStore((s) => s.isLoggedIn);
    const isAdmin = useAuthStore((s) => s.isAdmin);
    const themePref = useThemeStore((s) => s.pref);
    const setThemePref = useThemeStore((s) => s.setPref);
    const mixed = usePrefs((s) => s.mixed);
    const historyItems = usePlaybackHistory((s) => s.items);

    const [open, setOpen] = useState(false);
    const [query, setQuery] = useState('');
    const [results, setResults] = useState<Media[]>([]);
    const [loading, setLoading] = useState(false);
    const [activeIdx, setActiveIdx] = useState(0);
    const inputRef = useRef<HTMLInputElement>(null);

    // 全局快捷键：Ctrl+K / Cmd+K / '/' 打开面板
    useEffect(() => {
        const onKeyDown = (e: KeyboardEvent) => {
            if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
                e.preventDefault();
                setOpen((prev) => !prev);
                return;
            }
            if (
                e.key === '/' &&
                !e.ctrlKey &&
                !e.metaKey &&
                !e.altKey &&
                !(e.target instanceof HTMLInputElement) &&
                !(e.target instanceof HTMLTextAreaElement) &&
                !(e.target instanceof HTMLSelectElement) &&
                !(e.target as HTMLElement | null)?.isContentEditable
            ) {
                e.preventDefault();
                setOpen(true);
            }
        };
        const onOpenEvent = () => setOpen(true);

        window.addEventListener('keydown', onKeyDown);
        window.addEventListener(OPEN_COMMAND_PALETTE_EVENT, onOpenEvent);
        return () => {
            window.removeEventListener('keydown', onKeyDown);
            window.removeEventListener(OPEN_COMMAND_PALETTE_EVENT, onOpenEvent);
        };
    }, []);

    useEffect(() => {
        if (!open) {
            setQuery('');
            setResults([]);
            setActiveIdx(0);
            return;
        }
        const timer = window.setTimeout(() => inputRef.current?.focus(), 20);
        return () => window.clearTimeout(timer);
    }, [open]);

    // 搜索媒体
    useEffect(() => {
        const q = query.trim();
        if (!open || !q) {
            setResults([]);
            setLoading(false);
            return;
        }
        let cancelled = false;
        setLoading(true);
        const timer = window.setTimeout(() => {
            Api.listMedia({ search: q, limit: 8, type: mixed ? undefined : 'video', activeOnly: true })
                .then((res) => {
                    if (!cancelled) {
                        setResults(res.items || []);
                        setActiveIdx(0);
                    }
                })
                .catch(() => {
                    if (!cancelled) setResults([]);
                })
                .finally(() => {
                    if (!cancelled) setLoading(false);
                });
        }, 220);
        return () => {
            cancelled = true;
            window.clearTimeout(timer);
        };
    }, [query, open, mixed]);

    const actions = useMemo<CommandAction[]>(() => {
        const list: CommandAction[] = [
            { id: 'nav-home', icon: '🏠', label: t('nav.home'), hint: '/', run: () => navigate('/') },
            { id: 'nav-lib', icon: '🎬', label: t('nav.mediaLib'), hint: '/library', run: () => navigate('/library') }
        ];
        if (isLoggedIn) {
            list.push(
                { id: 'nav-col', icon: '⭐', label: t('nav.collections'), hint: '/collections', run: () => navigate('/collections') },
                { id: 'nav-up', icon: '📤', label: t('nav.upload'), hint: '/upload', run: () => navigate('/upload') },
                { id: 'nav-prof', icon: '👤', label: t('profile.title'), hint: '/profile', run: () => navigate('/profile') }
            );
        }
        if (isAdmin) {
            list.push({ id: 'nav-adm', icon: '⚙️', label: t('nav.admin'), hint: '/admin', run: () => navigate('/admin') });
        }
        const nextTheme = themePref === 'dark' ? 'light' : themePref === 'light' ? 'system' : 'dark';
        list.push({
            id: 'toggle-theme',
            icon: nextTheme === 'light' ? '☀️' : nextTheme === 'dark' ? '🌙' : '🖥️',
            label: `${t('theme.label')}: ${t(`theme.${nextTheme}`)}`,
            run: () => setThemePref(nextTheme)
        });
        const nextLang = i18n.language === 'zh-CN' ? 'en-US' : 'zh-CN';
        list.push({
            id: 'toggle-lang',
            icon: '🌐',
            label: `${t('profile.language')}: ${nextLang === 'zh-CN' ? '简体中文' : 'English'}`,
            run: () => void changeLanguage(nextLang)
        });
        return list;
    }, [t, navigate, isLoggedIn, isAdmin, themePref, setThemePref, i18n.language]);

    const qLower = query.trim().toLowerCase();
    const filteredActions = useMemo(() => {
        if (!qLower) return actions;
        const q = encodeURIComponent(query.trim());
        return [
            ['media', '▶', t('nav.mediaLib'), '/library?sort=relevance:desc&search='],
            ['authors', '◎', t('nav.authors'), '/library?index=authors&q='],
            ['tags', '#', t('nav.tags'), '/library?index=tags&q=']
        ]
            .map(([id, icon, label, path]) => ({ id, icon, label: label + ' · ' + query, hint: '↵', run: () => navigate(path + q) }))
            .concat(actions.filter((a) => a.label.toLowerCase().includes(qLower)).map((a) => ({ ...a, hint: a.hint || '' })));
    }, [actions, qLower, query, t, navigate]);

    const recentSlice = useMemo(() => {
        if (qLower) return [];
        return historyItems.filter((m) => mixed || m.mimeType.startsWith('video/')).slice(0, 5);
    }, [historyItems, qLower, mixed]);

    const flatItems = useMemo(() => {
        const items: { key: string; onSelect: () => void }[] = [];
        for (const m of results) {
            items.push({ key: 'm-' + m.id, onSelect: () => navigate('/view/' + m.id) });
        }
        for (const h of recentSlice) {
            items.push({ key: 'h-' + h.id, onSelect: () => navigate('/view/' + h.id) });
        }
        for (const a of filteredActions) {
            items.push({ key: 'a-' + a.id, onSelect: a.run });
        }
        return items;
    }, [results, recentSlice, filteredActions, navigate]);

    const handleKeyDown = (e: React.KeyboardEvent) => {
        if (e.key === 'Escape') {
            e.preventDefault();
            setOpen(false);
            return;
        }
        if (e.key === 'ArrowDown') {
            e.preventDefault();
            if (flatItems.length > 0) setActiveIdx((i) => (i + 1) % flatItems.length);
            return;
        }
        if (e.key === 'ArrowUp') {
            e.preventDefault();
            if (flatItems.length > 0) setActiveIdx((i) => (i - 1 + flatItems.length) % flatItems.length);
            return;
        }
        if (e.key === 'Enter') {
            if (flatItems[activeIdx]) {
                e.preventDefault();
                flatItems[activeIdx].onSelect();
                setOpen(false);
            } else if (query.trim()) {
                e.preventDefault();
                navigate('/library?search=' + encodeURIComponent(query.trim()));
                setOpen(false);
            }
        }
    };

    if (!open) return null;

    let cursor = 0;

    return (
        <div className="cmd-overlay" onClick={() => setOpen(false)} role="dialog" aria-modal="true" aria-label={t('cmd.placeholder')}>
            <div className="cmd-dialog" onClick={(e) => e.stopPropagation()} onKeyDown={handleKeyDown}>
                <div className="cmd-input-row">
                    <SearchIcon size={18} className="text-muted" />
                    <input
                        ref={inputRef}
                        className="cmd-input"
                        placeholder={t('cmd.placeholder')}
                        value={query}
                        onChange={(e) => {
                            setQuery(e.target.value);
                            setActiveIdx(0);
                        }}
                    />
                    <span className="cmd-kbd">ESC</span>
                </div>

                <div className="cmd-body">
                    {query.trim() && (
                        <div>
                            <div className="cmd-section-title">{loading ? t('common.loading') : t('cmd.mediaResults')}</div>
                            {!loading && results.length === 0 ? (
                                <button
                                    type="button"
                                    className="cmd-item"
                                    onClick={() => {
                                        navigate('/library?search=' + encodeURIComponent(query.trim()));
                                        setOpen(false);
                                    }}
                                >
                                    <span>🔍</span>
                                    <span className="cmd-item-title">{t('cmd.searchInLibrary', { q: query.trim() })}</span>
                                </button>
                            ) : (
                                results.map((m) => {
                                    const idx = cursor++;
                                    return (
                                        <button
                                            key={m.id}
                                            type="button"
                                            className={`cmd-item${activeIdx === idx ? ' active' : ''}`}
                                            onMouseEnter={() => setActiveIdx(idx)}
                                            onClick={() => {
                                                navigate('/view/' + m.id);
                                                setOpen(false);
                                            }}
                                        >
                                            <span>{getMediaIcon(m.mimeType)}</span>
                                            <span className="cmd-item-title">{m.title}</span>
                                            <span className="cmd-item-sub">
                                                {m.duration ? formatDuration(m.duration) + ' · ' : ''}
                                                {formatFileSize(m.fileSize)}
                                            </span>
                                        </button>
                                    );
                                })
                            )}
                        </div>
                    )}

                    {recentSlice.length > 0 && (
                        <div>
                            <div className="cmd-section-title">{t('cmd.recentHistory')}</div>
                            {recentSlice.map((h) => {
                                const idx = cursor++;
                                return (
                                    <button
                                        key={h.id}
                                        type="button"
                                        className={`cmd-item${activeIdx === idx ? ' active' : ''}`}
                                        onMouseEnter={() => setActiveIdx(idx)}
                                        onClick={() => {
                                            navigate('/view/' + h.id);
                                            setOpen(false);
                                        }}
                                    >
                                        <span>{getMediaIcon(h.mimeType)}</span>
                                        <span className="cmd-item-title">{h.title}</span>
                                        <span className="cmd-item-sub">{h.currentTime >= 5 ? formatDuration(h.currentTime) : t('cmd.viewed')}</span>
                                    </button>
                                );
                            })}
                        </div>
                    )}

                    {filteredActions.length > 0 && (
                        <div>
                            <div className="cmd-section-title">{t('cmd.quickActions')}</div>
                            {filteredActions.map((a) => {
                                const idx = cursor++;
                                return (
                                    <button
                                        key={a.id}
                                        type="button"
                                        className={`cmd-item${activeIdx === idx ? ' active' : ''}`}
                                        onMouseEnter={() => setActiveIdx(idx)}
                                        onClick={() => {
                                            a.run();
                                            setOpen(false);
                                        }}
                                    >
                                        <span>{a.icon}</span>
                                        <span className="cmd-item-title">{a.label}</span>
                                        {a.hint && <span className="cmd-item-sub">{a.hint}</span>}
                                    </button>
                                );
                            })}
                        </div>
                    )}
                </div>
            </div>
        </div>
    );
}
