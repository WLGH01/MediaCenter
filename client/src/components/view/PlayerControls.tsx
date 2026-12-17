import { SkipBack, SkipForward } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { usePlaylistStore } from '../../stores/playlist';
import { usePlayerSettings } from '../../stores/playerSettings';
import { useAuthStore } from '../../stores/auth';
import { Api } from '../../api';
import type { LoopMode, PlayOrder } from '../../stores/playlist';
import type { Media } from '../../types';
import { getMediaType } from '../../utils';
import { notify } from '../../utils/notify';
import Modal from '../../components/feedback/Modal';

interface Props {
    media: Media;
    countdown?: number;
}

export default function PlayerControls({ media, countdown = 0 }: Props) {
    const { t } = useTranslation();
    const navigate = useNavigate();
    const playlist = usePlaylistStore();
    const playerSettings = usePlayerSettings();
    const { queue, currentIndex } = playlist;
    const total = queue.length;
    const [showDuration, setShowDuration] = useState(false);
    const [durationInput, setDurationInput] = useState('');

    const goPrev = () => {
        const state = usePlaylistStore.getState();
        if (state.queue.length <= 1) return;
        const prevIdx = state.getPrevIndex();
        if (prevIdx >= 0) {
            usePlaylistStore.setState({ currentIndex: prevIdx });
        }
    };

    const goNext = () => {
        const state = usePlaylistStore.getState();
        if (state.queue.length <= 1) return;
        const nextIdx = state.getManualNext();
        if (nextIdx >= 0) {
            usePlaylistStore.setState({ currentIndex: nextIdx });
        }
    };

    // 循环控制：不循环 → 单曲循环 → 列表循环
    const cycleLoop = () => {
        const { loopMode } = usePlaylistStore.getState();
        const modes: LoopMode[] = ['off', 'repeatOne', 'repeatAll'];
        const next = modes[(modes.indexOf(loopMode) + 1) % modes.length];
        playlist.setLoopMode(next);
    };

    // 播放列表推进：顺序 → 随机 → 手动
    const cycleOrder = () => {
        const { playOrder } = usePlaylistStore.getState();
        const orders: PlayOrder[] = ['sequential', 'shuffle', 'manual'];
        const next = orders[(orders.indexOf(playOrder) + 1) % orders.length];
        playlist.setPlayOrder(next);
    };

    const openDurationEdit = () => {
        setDurationInput(String(usePlayerSettings.getState().staticImageDuration || ''));
        setShowDuration(true);
    };

    const saveDuration = () => {
        const val = durationInput === '' ? 0 : Number(durationInput);
        if (isNaN(val) || val < 0) {
            notify.error(t('view.durationError'));
            return;
        }
        usePlayerSettings.getState().setStaticImageDuration(val);
        notify.success(t('view.durationSaved'));
        setShowDuration(false);
    };

    const state = usePlaylistStore.getState();
    const loopMode = state.loopMode;
    const playOrder = state.playOrder;
    const hasPrev = state.hasPrev;
    const hasNext = state.hasNext;

    // 键盘快捷键（Ctrl 前缀：播单切换）
    useEffect(() => {
        const handler = (e: KeyboardEvent) => {
            if (!e.ctrlKey || e.metaKey) return;
            if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
            switch (e.key) {
                case 'ArrowLeft':
                    e.preventDefault();
                    goPrev();
                    break;
                case 'ArrowRight':
                    e.preventDefault();
                    goNext();
                    break;
                case 'l':
                case 'L':
                    e.preventDefault();
                    cycleLoop();
                    break;
                case 'Delete':
                    if (useAuthStore.getState().isAdmin && window.confirm(t('view.delete') + ' · ' + media.title + '?')) {
                        e.preventDefault();
                        notify.promise(Api.deleteMedia(media.id), {
                            loading: t('view.deleting'),
                            success: t('view.deleteSuccess'),
                            onSuccess: () => {
                                const removed = usePlaylistStore.getState().removeById(media.id);
                                if (removed === null) {
                                    navigate('/');
                                }
                            }
                        });
                    }
                    break;
            }
        };
        window.addEventListener('keydown', handler);
        return () => window.removeEventListener('keydown', handler);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [media.id]);

    if (total <= 1 && getMediaType(media.mimeType) === 'video') return null;
    return (
        <>
            <div className="player-controls">
                <div className="player-controls-left">
                    <button className="btn btn-secondary btn-sm" disabled={!hasPrev} onClick={goPrev}>
                        <SkipBack size={15} /> {t('view.prev')}
                    </button>
                    {total > 1 && currentIndex >= 0 && (
                        <span className="player-controls-position">
                            {currentIndex + 1} / {total}
                        </span>
                    )}
                    <button className="btn btn-secondary btn-sm" disabled={!hasNext} onClick={goNext}>
                        {t('view.next')} <SkipForward size={15} />
                    </button>
                    {getMediaType(media.mimeType) === 'image' && (
                        <button className="btn btn-secondary btn-sm" onClick={openDurationEdit} title={t('view.setPlayDuration')}>
                            {countdown > 0
                                ? t('view.timerSeconds', { n: countdown })
                                : playerSettings.staticImageDuration > 0
                                  ? t('view.timerSeconds', {
                                        n: playerSettings.staticImageDuration
                                    })
                                  : t('view.timing')}
                        </button>
                    )}
                </div>
                <div className="player-controls-right">
                    <button className="btn btn-secondary btn-sm" onClick={cycleOrder} title={t('view.orderLabel')}>
                        {t(`view.order${playOrder.charAt(0).toUpperCase()}${playOrder.slice(1)}`)}
                    </button>
                    <button className="btn btn-secondary btn-sm" onClick={cycleLoop} title={t('view.loopLabel')}>
                        {t(`view.loop${loopMode.charAt(0).toUpperCase()}${loopMode.slice(1)}`)}
                    </button>
                </div>
            </div>

            <Modal
                open={showDuration}
                title={t('view.setPlayDuration')}
                onClose={() => setShowDuration(false)}
                footer={
                    <>
                        <button className="btn btn-secondary" onClick={() => setShowDuration(false)}>
                            {t('common.cancel')}
                        </button>
                        <button className="btn btn-primary" onClick={saveDuration}>
                            {t('common.save')}
                        </button>
                    </>
                }
            >
                <p className="text-sm text-secondary mb-16">{t('view.staticImageDurationHint')}</p>
                <input className="form-input" type="number" min="0" value={durationInput} onChange={(e) => setDurationInput(e.target.value)} placeholder={t('view.timing')} autoFocus />
            </Modal>
        </>
    );
}
