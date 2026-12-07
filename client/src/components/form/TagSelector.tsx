import { useState, useEffect, useRef, useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { Api } from '../../api';
import type { Tag } from '../../types';
import { useClickOutside } from '../../hooks/useClickOutside';

interface Props {
    selected: string[];
    onChange: (tags: string[]) => void;
    placeholder?: string;
}

export default function TagSelector({ selected, onChange, placeholder }: Props) {
    const { t } = useTranslation();
    const [popularTags, setPopularTags] = useState<Tag[]>([]);
    const [remoteTags, setRemoteTags] = useState<Tag[] | null>(null);
    const [input, setInput] = useState('');
    const [showDropdown, setShowDropdown] = useState(false);
    const [highlightIdx, setHighlightIdx] = useState(-1);
    const wrapperRef = useRef<HTMLDivElement>(null);

    useClickOutside(wrapperRef, () => setShowDropdown(false));

    // 首屏加载热门前 100 个标签（突破后端默认 20 条上限）
    useEffect(() => {
        Api.listTags({ limit: 100, sortBy: 'mediaCount', sortOrder: 'desc' })
            .then((data) => setPopularTags(data.tags || []))
            .catch(() => { });
    }, []);

    // 输入关键词时防抖走后端实时模糊搜索（支持大型标签库）
    useEffect(() => {
        const q = input.trim();
        if (!q) {
            setRemoteTags(null);
            return;
        }
        let cancelled = false;
        const timer = window.setTimeout(() => {
            Api.listTags({ search: q, limit: 30, sortBy: 'mediaCount', sortOrder: 'desc' })
                .then((data) => {
                    if (!cancelled) setRemoteTags(data.tags || []);
                })
                .catch(() => { });
        }, 180);
        return () => {
            cancelled = true;
            window.clearTimeout(timer);
        };
    }, [input]);

    const filteredTags = useMemo(() => {
        const q = input.trim().toLowerCase();
        if (!q) {
            // 空输入焦点时展示热门未选标签，方便快速点选
            return popularTags.filter((item) => !selected.includes(item.name)).slice(0, 15);
        }
        // 合并本地热门缓存 + 远端匹配，去重并按相关性排序
        const mergedMap = new Map<string, Tag>();
        for (const item of popularTags) mergedMap.set(item.id, item);
        for (const item of remoteTags ?? []) mergedMap.set(item.id, item);

        const matched = Array.from(mergedMap.values()).filter((item) => {
            if (selected.includes(item.name)) return false;
            if (item.name.toLowerCase().includes(q)) return true;
            return item.altNames?.some((a) => a.toLowerCase().includes(q)) ?? false;
        });

        matched.sort((a, b) => {
            const aStarts = a.name.toLowerCase().startsWith(q) ? 2 : 0;
            const aAlt = a.altNames?.some((n) => n.toLowerCase().startsWith(q)) ? 1 : 0;
            const bStarts = b.name.toLowerCase().startsWith(q) ? 2 : 0;
            const bAlt = b.altNames?.some((n) => n.toLowerCase().startsWith(q)) ? 1 : 0;
            const scoreDiff = bStarts + bAlt - (aStarts + aAlt);
            if (scoreDiff !== 0) return scoreDiff;
            return (b.mediaCount ?? 0) - (a.mediaCount ?? 0);
        });
        return matched.slice(0, 25);
    }, [input, popularTags, remoteTags, selected]);

    const addTag = (name: string) => {
        const trimmed = name.trim();
        if (!trimmed) return;
        if (!selected.includes(trimmed)) {
            onChange([...selected, trimmed]);
        }
        setInput('');
        setHighlightIdx(-1);
        setShowDropdown(false);
    };

    const removeTag = (name: string) => {
        onChange(selected.filter((item) => item !== name));
    };

    const handleKeyDown = (e: React.KeyboardEvent) => {
        if (showDropdown && filteredTags.length > 0) {
            if (e.key === 'ArrowDown') {
                e.preventDefault();
                setHighlightIdx((prev) => (prev < filteredTags.length - 1 ? prev + 1 : 0));
                return;
            }
            if (e.key === 'ArrowUp') {
                e.preventDefault();
                setHighlightIdx((prev) => (prev > 0 ? prev - 1 : filteredTags.length - 1));
                return;
            }
            if (e.key === 'Enter' && highlightIdx >= 0) {
                e.preventDefault();
                addTag(filteredTags[highlightIdx].name);
                return;
            }
            if (e.key === 'Escape') {
                setShowDropdown(false);
                return;
            }
        }
        if (e.key === 'Enter' && input.trim()) {
            e.preventDefault();
            addTag(input.trim());
        } else if (e.key === 'Backspace' && !input && selected.length > 0) {
            removeTag(selected[selected.length - 1]);
        }
    };

    return (
        <div className="tag-selector-wrapper" ref={wrapperRef}>
            {selected.length > 0 && (
                <div className="tag-selector-tags">
                    {selected.map((name) => (
                        <span key={name} className="tag-badge">
                            #{name}
                            <button type="button" className="tag-remove" onClick={() => removeTag(name)}>
                                ×
                            </button>
                        </span>
                    ))}
                </div>
            )}
            <div className="pos-relative">
                <input
                    className="form-input tag-selector-input"
                    type="text"
                    value={input}
                    onChange={(e) => {
                        setInput(e.target.value);
                        setShowDropdown(true);
                        setHighlightIdx(-1);
                    }}
                    onFocus={() => setShowDropdown(true)}
                    onKeyDown={handleKeyDown}
                    placeholder={placeholder || t('common.tagsPlaceholder')}
                />
                {showDropdown && filteredTags.length > 0 && (
                    <div className="tag-selector-dropdown">
                        {!input.trim() && (
                            <div className="tag-dropdown-header">{t('library.popularTags')}</div>
                        )}
                        {filteredTags.map((tag, i) => (
                            <div
                                key={tag.id}
                                className={`tag-dropdown-item${i === highlightIdx ? ' tag-dropdown-active' : ''}`}
                                onMouseDown={(e) => {
                                    e.preventDefault();
                                    addTag(tag.name);
                                }}
                                onMouseEnter={() => setHighlightIdx(i)}
                            >
                                <span className="tag-dropdown-main">
                                    <span className="tag-dropdown-name">{tag.name}</span>
                                    {tag.altNames && tag.altNames.length > 0 && (
                                        <span className="tag-dropdown-alt">{tag.altNames.join(', ')}</span>
                                    )}
                                </span>
                                {tag.mediaCount != null && (
                                    <span className="tag-dropdown-count">{tag.mediaCount}</span>
                                )}
                            </div>
                        ))}
                    </div>
                )}
            </div>
        </div>
    );
}
