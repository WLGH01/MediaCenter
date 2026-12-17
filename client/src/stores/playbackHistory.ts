import { create } from 'zustand';
import type { Media } from '../types';
import { STORAGE_PREFIX } from '../config';

let STORAGE_KEY = STORAGE_PREFIX + 'playback_history:guest';
export function switchHistory(id?: string) {
    STORAGE_KEY = STORAGE_PREFIX + 'playback_history:' + (id || 'guest');
    usePlaybackHistory.setState({ items: loadHistory() });
}
const MAX_HISTORY_ITEMS = 24;

export interface PlaybackHistoryEntry {
    id: string;
    title: string;
    mimeType: string;
    fileSize: number;
    duration: number | null;
    createdAt: string;
    currentTime: number;
    updatedAt: number;
    thumbUrl?: string | null;
    authorId?: string | null;
    authorName?: string | null;
    uploaderId?: string;
    uploaderName?: string | null;
}

interface PlaybackHistoryState {
    items: PlaybackHistoryEntry[];
    recordVisit(media: Media): void;
    saveProgress(media: Media, currentTime: number, totalDuration?: number): void;
    getResumeTime(id: string): number;
    removeEntry(id: string): void;
    clearHistory(): void;
}

function loadHistory(): PlaybackHistoryEntry[] {
    try {
        const raw = localStorage.getItem(STORAGE_KEY);
        if (!raw) return [];
        const parsed = JSON.parse(raw);
        return Array.isArray(parsed) ? parsed : [];
    } catch {
        return [];
    }
}

function persistHistory(items: PlaybackHistoryEntry[]) {
    try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(items));
    } catch {
        /* ignore quota errors */
    }
}

export const usePlaybackHistory = create<PlaybackHistoryState>((set, get) => ({
    items: loadHistory(),

    recordVisit: (media) => {
        set((state) => {
            const existing = state.items.find((x) => x.id === media.id);
            const entry: PlaybackHistoryEntry = {
                id: media.id,
                title: media.title,
                mimeType: media.mimeType,
                fileSize: media.fileSize,
                duration: media.duration ?? existing?.duration ?? null,
                createdAt: media.createdAt,
                currentTime: existing?.currentTime ?? 0,
                updatedAt: Date.now(),
                thumbUrl: media.thumbUrl ?? existing?.thumbUrl ?? null,
                authorId: media.author?.id ?? media.authorId ?? existing?.authorId ?? null,
                authorName: media.author?.name ?? media.authorName ?? existing?.authorName ?? null,
                uploaderId: media.uploaderId,
                uploaderName: media.uploaderName ?? existing?.uploaderName ?? null
            };
            const next = [entry, ...state.items.filter((x) => x.id !== media.id)].slice(0, MAX_HISTORY_ITEMS);
            persistHistory(next);
            return { items: next };
        });
    },

    saveProgress: (media, currentTime, totalDuration) => {
        if (!Number.isFinite(currentTime) || currentTime < 0) return;
        const dur = totalDuration && Number.isFinite(totalDuration) && totalDuration > 0 ? totalDuration : (media.duration ?? 0);
        const isCompleted = dur > 0 && currentTime / dur >= 0.95;
        const normalizedTime = isCompleted ? 0 : Math.floor(currentTime);

        set((state) => {
            const existing = state.items.find((x) => x.id === media.id);
            const entry: PlaybackHistoryEntry = {
                id: media.id,
                title: media.title,
                mimeType: media.mimeType,
                fileSize: media.fileSize,
                duration: dur > 0 ? dur : (media.duration ?? existing?.duration ?? null),
                createdAt: media.createdAt,
                currentTime: normalizedTime,
                updatedAt: Date.now(),
                thumbUrl: media.thumbUrl ?? existing?.thumbUrl ?? null,
                authorId: media.author?.id ?? media.authorId ?? existing?.authorId ?? null,
                authorName: media.author?.name ?? media.authorName ?? existing?.authorName ?? null,
                uploaderId: media.uploaderId,
                uploaderName: media.uploaderName ?? existing?.uploaderName ?? null
            };
            const next = [entry, ...state.items.filter((x) => x.id !== media.id)].slice(0, MAX_HISTORY_ITEMS);
            persistHistory(next);
            return { items: next };
        });
    },

    getResumeTime: (id) => {
        const found = get().items.find((x) => x.id === id);
        if (!found) return 0;
        // 至少观看了 5 秒才自动续播，避免刚点开就触发
        return found.currentTime >= 5 ? found.currentTime : 0;
    },

    removeEntry: (id) => {
        set((state) => {
            const next = state.items.filter((x) => x.id !== id);
            persistHistory(next);
            return { items: next };
        });
    },

    clearHistory: () => {
        persistHistory([]);
        set({ items: [] });
    }
}));
