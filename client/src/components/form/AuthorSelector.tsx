import { useState, useEffect, useRef, useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { Api } from '../../api';
import type { Author } from '../../types';
import { useClickOutside } from '../../hooks/useClickOutside';

interface Props {
    value: string;
    onChange: (value: string) => void;
    placeholder?: string;
}

export default function AuthorSelector({ value, onChange, placeholder }: Props) {
    const { t } = useTranslation();
    const [popularAuthors, setPopularAuthors] = useState<Author[]>([]);
    const [remoteAuthors, setRemoteAuthors] = useState<Author[] | null>(null);
    const [input, setInput] = useState(value);
    const [showDropdown, setShowDropdown] = useState(false);
    const [highlightIdx, setHighlightIdx] = useState(-1);
    const wrapperRef = useRef<HTMLDivElement>(null);
    const prevValueRef = useRef(value);

    useClickOutside(wrapperRef, () => setShowDropdown(false));

    // 同步外部 value 变化
    useEffect(() => {
        if (value !== prevValueRef.current) {
            setInput(value);
            prevValueRef.current = value;
        }
    }, [value]);

    // 首屏拉取热门前 100 位作者
    useEffect(() => {
        Api.listAuthors({ limit: 100, sortBy: 'mediaCount', sortOrder: 'desc' })
            .then((data) => setPopularAuthors(data.authors || []))
            .catch(() => { });
    }, []);

    // 输入时防抖远端检索
    useEffect(() => {
        const q = input.trim();
        if (!q) {
            setRemoteAuthors(null);
            return;
        }
        let cancelled = false;
        const timer = window.setTimeout(() => {
            Api.listAuthors({ search: q, limit: 30, sortBy: 'mediaCount', sortOrder: 'desc' })
                .then((data) => {
                    if (!cancelled) setRemoteAuthors(data.authors || []);
                })
                .catch(() => { });
        }, 180);
        return () => {
            cancelled = true;
            window.clearTimeout(timer);
        };
    }, [input]);

    const filtered = useMemo(() => {
        const q = input.trim().toLowerCase();
        if (!q) return [];
        const mergedMap = new Map<string, Author>();
        for (const a of popularAuthors) mergedMap.set(a.id, a);
        for (const a of remoteAuthors ?? []) mergedMap.set(a.id, a);

        const matched = Array.from(mergedMap.values()).filter((a) => {
            if (a.name.toLowerCase().includes(q)) return true;
            return a.altNames?.some((alt) => alt.toLowerCase().includes(q)) ?? false;
        });
        matched.sort((a, b) => {
            const aNameStarts = a.name.toLowerCase().startsWith(q) ? 2 : 0;
            const aAltStarts = a.altNames?.some((alt) => alt.toLowerCase().startsWith(q)) ? 1 : 0;
            const bNameStarts = b.name.toLowerCase().startsWith(q) ? 2 : 0;
            const bAltStarts = b.altNames?.some((alt) => alt.toLowerCase().startsWith(q)) ? 1 : 0;
            const diff = bNameStarts + bAltStarts - (aNameStarts + aAltStarts);
            if (diff !== 0) return diff;
            return (b.mediaCount ?? 0) - (a.mediaCount ?? 0);
        });
        return matched.slice(0, 25);
    }, [input, popularAuthors, remoteAuthors]);

    const displayList = input.trim() ? filtered : popularAuthors.slice(0, 20);

    const selectAuthor = (name: string) => {
        setInput(name);
        onChange(name);
        setShowDropdown(false);
        setHighlightIdx(-1);
    };

    const handleInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
        const v = e.target.value;
        setInput(v);
        onChange(v);
        setShowDropdown(true);
        setHighlightIdx(-1);
    };

    const handleKeyDown = (e: React.KeyboardEvent) => {
        if (showDropdown && displayList.length > 0) {
            if (e.key === 'ArrowDown') {
                e.preventDefault();
                setHighlightIdx((prev) => (prev < displayList.length - 1 ? prev + 1 : 0));
                return;
            }
            if (e.key === 'ArrowUp') {
                e.preventDefault();
                setHighlightIdx((prev) => (prev > 0 ? prev - 1 : displayList.length - 1));
                return;
            }
            if (e.key === 'Enter' && highlightIdx >= 0) {
                e.preventDefault();
                selectAuthor(displayList[highlightIdx].name);
                return;
            }
            if (e.key === 'Escape') {
                setShowDropdown(false);
                return;
            }
        }
        if (e.key === 'Enter') {
            setShowDropdown(false);
        }
    };

    return (
        <div className="tag-selector-wrapper" ref={wrapperRef}>
            <div className="pos-relative">
                <input
                    className="form-input"
                    value={input}
                    onChange={handleInputChange}
                    onFocus={() => setShowDropdown(true)}
                    onKeyDown={handleKeyDown}
                    placeholder={placeholder}
                    autoComplete="off"
                />
                {showDropdown && displayList.length > 0 && (
                    <div className="tag-selector-dropdown">
                        {displayList.map((a, i) => (
                            <div
                                key={a.id}
                                className={`tag-dropdown-item${i === highlightIdx ? ' tag-dropdown-active' : ''}`}
                                onMouseDown={(e) => {
                                    e.preventDefault();
                                    selectAuthor(a.name);
                                }}
                                onMouseEnter={() => setHighlightIdx(i)}
                            >
                                <span className="tag-dropdown-main">
                                    <span className="tag-dropdown-name">{a.name}</span>
                                    {a.altNames && a.altNames.length > 0 && (
                                        <span className="tag-dropdown-alt">{a.altNames.join(', ')}</span>
                                    )}
                                </span>
                                <span className="tag-dropdown-count">{a.mediaCount ?? 0}</span>
                            </div>
                        ))}
                    </div>
                )}
                {showDropdown && input.trim() && filtered.length === 0 && popularAuthors.length > 0 && (
                    <div className="tag-selector-dropdown">
                        <div className="tag-dropdown-empty">{t('admin.authors.noMatch')}</div>
                    </div>
                )}
            </div>
        </div>
    );
}
