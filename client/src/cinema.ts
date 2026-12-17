import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { create } from 'zustand';
import { Api } from './api';
import { useAuthStore } from './stores/auth';
import { usePlaybackHistory } from './stores/playbackHistory';
import type { CardMedia } from './components/list/MediaCard';
export const usePrefs = create<{ mixed: boolean; preview: boolean; toggle: (key: 'mixed' | 'preview') => void }>((set, get) => ({
    mixed: localStorage.getItem('mc-mixed') === '1',
    preview: localStorage.getItem('mc-preview') !== '0',
    toggle: (key) => {
        const next = !get()[key];
        localStorage.setItem('mc-' + key, next ? '1' : '0');
        set({ [key]: next });
    }
}));
export function useCopy() {
    const { i18n } = useTranslation();
    return (cn: string, en: string) => (i18n.language.startsWith('en') ? en : cn);
}
export function useHistoryItems(all = false) {
    const user = useAuthStore((s) => s.user);
    const mixed = usePrefs((s) => s.mixed);
    const local = usePlaybackHistory((s) => s.items);
    const result = useQuery({ queryKey: ['watch', user?.id, all], queryFn: () => Api.history(all), enabled: !!user, staleTime: 0, retry: false, meta: { silent: true } });
    const items: (CardMedia & { seconds: number })[] =
        user && result.data
            ? (result.data.items || []).map((p) => ({
                  id: p.media_id,
                  streamUrl: p.streamUrl,
                  height: p.height,
                  authorName: p.authorName,
                  authorId: p.authorId,
                  title: p.title,
                  mimeType: p.mime_type,
                  createdAt: p.last_watched_at,
                  fileSize: 0,
                  duration: p.duration_sec,
                  thumbUrl: p.thumbUrl,
                  seconds: p.completed ? 0 : p.position_sec
              }))
            : local.map((p) => ({ ...p, seconds: p.currentTime }));
    const unique = new Map<string, (typeof items)[number]>();
    for (const m of items) if ((mixed || m.mimeType.startsWith('video/')) && (all || m.seconds > 0) && !unique.has(m.id)) unique.set(m.id, m);
    return [...unique.values()];
}
export const quality = (h?: number) => (!h ? '' : h >= 2160 ? '4K' : h >= 1440 ? '2K' : h + 'p');
