import { useNavigate, useSearchParams } from 'react-router-dom';
import { useAuthStore } from '../../stores/auth';
import { queryClient } from '../../queryClient';
import { ApiError } from '../../apiError';
import { useCopy, quality } from '../../cinema';
import PlayerMeta from './PlayerMeta';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Api, resolveApiUrl } from '../../api';
import type { Media } from '../../types';
import { usePlaylistStore } from '../../stores/playlist';
import { usePlayerSettings } from '../../stores/playerSettings';
import { usePlaybackHistory } from '../../stores/playbackHistory';
import { useStreamToken } from '../../hooks/useStreamToken';
import { notify } from '../../utils/notify';
import { formatDuration } from '../../utils';
import { DEBOUNCE_MS, SIGN_URL_TTL_MARGIN, SIGN_URL_EXPIRES_PARAM, PORTRAIT_VIDEO_MAX_HEIGHT_RATIO, VIDEO_DRAG_SEEK_THRESHOLD, VIDEO_DOUBLE_CLICK_MS } from '../../config';
import PlayerLayout from './PlayerLayout';
import Modal from '../feedback/Modal';
import { CameraIcon, KeyboardIcon, PipIcon, TheaterIcon } from '../base/Icons';

/** 进度浮层时间格式化（浏览器原生 Intl，UTC 基准）：0 秒显示 0:00、分钟不补前导零；支持 >=24h 不进位 */
const seekTimeFormatter = new Intl.DateTimeFormat('en-GB', {
    hour: '2-digit',
    hourCycle: 'h23',
    minute: '2-digit',
    second: '2-digit',
    timeZone: 'UTC'
});

function formatSeekTime(seconds: number): string {
    const total = Math.max(0, Math.floor(seconds));
    const hours = Math.floor(total / 3600);
    const dayPart = total % 86400;
    const str = seekTimeFormatter.format(new Date(dayPart * 1000));
    if (hours === 0) {
        return str.slice(3).replace(/^0/, '');
    }
    return `${hours}:${str.slice(3)}`;
}

interface Props {
    media: Media;
}

export default function VideoPlayer({ media }: Props) {
    const { t } = useTranslation();
    const c = useCopy(),
        navigate = useNavigate();
    const collection = useSearchParams()[0].get('collection');
    const [info, setInfo] = useState(false);
    const [nextId, setNextId] = useState('');
    useEffect(() => {
        if (collection)
            Api.next(collection, media.id)
                .then((r) => setNextId(r.nextId || ''))
                .catch(() => {});
    }, [media.id, collection]);
    const playerSettings = usePlayerSettings();
    const videoRef = useRef<HTMLVideoElement>(null);
    const playerRef = useRef<{ dispose: () => void } | null>(null);
    const autoPlayVideo = playerSettings.autoPlayVideo;
    const savedPlaybackRate = playerSettings.playbackRate;
    const savedVolume = playerSettings.volume;
    const savedMuted = playerSettings.muted;
    const theaterMode = playerSettings.theaterMode;
    const { streamUrl } = useStreamToken(media.id, media.streamUrl);
    const [portraitMaxWidth, setPortraitMaxWidth] = useState<number | null>(null);
    const [seekOverlay, setSeekOverlay] = useState<{ current: number; duration: number } | null>(null);
    const [hudText, setHudText] = useState<string | null>(null);
    const [showShortcuts, setShowShortcuts] = useState(false);
    const hudTimerRef = useRef<number | null>(null);

    const showHud = useCallback((text: string) => {
        setHudText(text);
        if (hudTimerRef.current !== null) window.clearTimeout(hudTimerRef.current);
        hudTimerRef.current = window.setTimeout(() => {
            hudTimerRef.current = null;
            setHudText(null);
        }, 1200);
    }, []);

    useEffect(
        () => () => {
            if (hudTimerRef.current !== null) window.clearTimeout(hudTimerRef.current);
        },
        []
    );

    const toggleTheater = useCallback(() => {
        const next = !usePlayerSettings.getState().theaterMode;
        usePlayerSettings.getState().setTheaterMode(next);
        showHud(next ? t('view.theaterOn') : t('view.theaterOff'));
    }, [showHud, t]);

    const togglePip = useCallback(async () => {
        const video = videoRef.current;
        if (!video || !document.pictureInPictureEnabled) return;
        try {
            if (document.pictureInPictureElement) {
                await document.exitPictureInPicture();
            } else {
                await video.requestPictureInPicture();
            }
        } catch {
            /* ignore browser PiP rejection */
        }
    }, []);

    const captureFrame = useCallback(() => {
        const video = videoRef.current;
        if (!video || !video.videoWidth || !video.videoHeight) return;
        try {
            const canvas = document.createElement('canvas');
            canvas.width = video.videoWidth;
            canvas.height = video.videoHeight;
            const ctx = canvas.getContext('2d');
            if (!ctx) return;
            ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
            const dataUrl = canvas.toDataURL('image/png');
            const a = document.createElement('a');
            a.href = dataUrl;
            const stamp = formatSeekTime(video.currentTime || 0).replace(/:/g, '-');
            a.download = `${media.title || 'frame'}-${stamp}.png`;
            a.click();
            notify.success(t('view.screenshotSaved'));
        } catch {
            notify.error(t('view.screenshotFailed'));
        }
    }, [media.title, t]);

    useEffect(() => {
        if (!videoRef.current) return;
        let disposed = false;
        const user = useAuthStore.getState().user?.id;
        let sessionId: string | undefined,
            revision: number | undefined,
            conflict = false,
            lastSent = 0,
            started = false;
        const resumeFromServer = user
            ? Api.readProgress(media.id)
                  .then(({ item }) => {
                      revision = item?.revision || 0;
                      return item?.completed ? 0 : item?.position_sec;
                  })
                  .catch(() => undefined)
            : Promise.resolve(undefined);
        let pending: Promise<unknown> = resumeFromServer;
        const report = (force = false) => {
            const el = videoRef.current || videoSnapshot;
            if (!user || !el || !started || !isFinite(el.duration) || el.duration <= 0 || (!force && Date.now() - lastSent < 10000)) return;
            const positionSec = el.currentTime,
                durationSec = el.duration,
                completed = el.ended || positionSec >= durationSec * 0.95;
            if (!positionSec && !completed) return;
            lastSent = Date.now();
            pending = pending
                .then(async () => {
                    if (conflict || useAuthStore.getState().user?.id !== user || revision === undefined) return;
                    const saved = await Api.progress(media.id, { positionSec, durationSec, completed, sessionId, revision });
                    sessionId = saved.sessionId;
                    revision = saved.revision;
                    void queryClient.invalidateQueries({ queryKey: ['watch', user] });
                })
                .catch((err) => {
                    if (err instanceof ApiError && err.status === 409) conflict = true;
                });
        };
        const flush = () => report(true);
        window.addEventListener('pagehide', flush);
        const videoSnapshot = videoRef.current;
        videoSnapshot.addEventListener(
            'playing',
            () => {
                started = true;
            },
            { once: true }
        );

        import('video.js').then((mod) => {
            if (disposed || !videoRef.current) return;
            const videojs = mod.default;
            const player = videojs(videoRef.current, {
                controls: true,
                autoplay: autoPlayVideo,
                preload: 'auto',
                fluid: true,
                playbackRates: [0.5, 0.75, 1, 1.25, 1.5, 2, 3],
                userActions: { hotkeys: true }
            });
            playerRef.current = player;

            player.ready(() => {
                Api.subtitles(media.id)
                    .then(({ tracks }) => {
                        if (!disposed)
                            for (const track of tracks || [])
                                player.addRemoteTextTrack(
                                    {
                                        kind: 'subtitles',
                                        label: (track.language || c('外挂字幕', 'External')) + ' · ' + track.format.toUpperCase(),
                                        src: resolveApiUrl(track.url + '&format=vtt'),
                                        srclang: track.language || 'und'
                                    },
                                    false
                                );
                    })
                    .catch(() => {});
                player.playbackRate(savedPlaybackRate);
                player.volume(savedVolume);
                player.muted(savedMuted);

                player.on('fullscreenchange', () => {
                    const event = player.isFullscreen() ? 'vjs-fullscreen-enter' : 'vjs-fullscreen-exit';
                    document.dispatchEvent(new CustomEvent(event));
                });

                async function refreshStream(): Promise<boolean> {
                    try {
                        const data = await Api.refreshStreamToken(media.id);
                        if (disposed || !videoRef.current) return false;
                        const newUrl = resolveApiUrl(data.streamUrl);
                        const video = videoRef.current;
                        if (video.src.endsWith(newUrl)) return false;
                        const ct = video.currentTime;
                        const wasPaused = video.paused;
                        video.src = newUrl;
                        video.currentTime = ct;
                        if (!wasPaused) video.play().catch(() => {});
                        return true;
                    } catch {
                        return false;
                    }
                }

                player.on('error', async () => {
                    const err = player.error();
                    if (!err) return;
                    if (err.code !== 3 && (await refreshStream())) return;
                    let errMsg: string;
                    switch (err.code) {
                        case 4:
                            errMsg = t('view.errorFormatUnsupported', { mimeType: media.mimeType });
                            break;
                        case 3:
                            errMsg = t('view.errorDecodeFailed');
                            break;
                        case 2:
                            errMsg = t('view.errorNetwork');
                            break;
                        default:
                            errMsg = t('view.errorUnknown', { code: err.code, message: err.message || '' });
                            break;
                    }
                    console.error('[VideoPlayer] 播放错误:', errMsg, err);
                });

                player.on('ratechange', () => {
                    const rate = player.playbackRate() ?? 1;
                    if (rate !== usePlayerSettings.getState().playbackRate) {
                        usePlayerSettings.getState().setPlaybackRate(rate);
                    }
                });

                player.on('volumechange', () => {
                    const vol = player.volume() ?? 1;
                    if (vol !== usePlayerSettings.getState().volume) {
                        usePlayerSettings.getState().setVolume(vol);
                    }
                    const muted = player.muted() ?? false;
                    if (muted !== usePlayerSettings.getState().muted) {
                        usePlayerSettings.getState().setMuted(muted);
                    }
                });

                const el = videoRef.current;
                let lastSavedAt = 0;
                if (el) {
                    const onMeta = async () => {
                        const vw = el.videoWidth,
                            vh = el.videoHeight;
                        if (vw > 0 && vh > 0 && vh > vw) {
                            const maxH = window.innerHeight * PORTRAIT_VIDEO_MAX_HEIGHT_RATIO;
                            const maxW = maxH * (vw / vh);
                            setPortraitMaxWidth(Math.round(maxW));
                        } else {
                            setPortraitMaxWidth(null);
                        }
                        // 断点续播
                        const remote = await resumeFromServer;
                        if (disposed || el.currentTime > 2) return;
                        const resume = remote ?? usePlaybackHistory.getState().getResumeTime(media.id);
                        if (resume > 0 && (!el.duration || resume < el.duration - 5)) {
                            el.currentTime = resume;
                            showHud(t('view.resumedFrom', { time: formatDuration(resume) }));
                        }
                    };
                    el.addEventListener('loadedmetadata', onMeta, { once: true });
                    if (el.readyState >= 1) onMeta();

                    const onTimeUpdate = () => {
                        const now = Date.now();
                        if (now - lastSavedAt < 3000) return;
                        lastSavedAt = now;
                        report();
                        if (useAuthStore.getState().user?.id === user) usePlaybackHistory.getState().saveProgress(media, el.currentTime, el.duration);
                    };
                    const onPause = () => {
                        report(true);
                        if (useAuthStore.getState().user?.id === user) usePlaybackHistory.getState().saveProgress(media, el.currentTime, el.duration);
                    };
                    el.addEventListener('timeupdate', onTimeUpdate);
                    el.addEventListener('pause', onPause);
                }

                player.on('ended', async () => {
                    report(true);
                    if (videoRef.current) {
                        if (useAuthStore.getState().user?.id === user) usePlaybackHistory.getState().saveProgress(media, videoRef.current.duration || 0, videoRef.current.duration);
                    }
                    if (collection) {
                        if (usePlayerSettings.getState().autoPlayVideo) {
                            const result = await Api.next(collection, media.id).catch(() => null);
                            if (!disposed && result?.nextId) navigate('/view/' + result.nextId + '?collection=' + collection);
                        }
                        return;
                    }
                    const nextIdx = usePlaylistStore.getState().getNextIndex();
                    if (nextIdx >= 0) {
                        const item = usePlaylistStore.getState().queue[nextIdx];
                        if (item && item.id === media.id) {
                            player.currentTime(0);
                            player.play();
                        } else if (item) {
                            usePlaylistStore.setState({ currentIndex: nextIdx });
                        }
                    }
                });

                let seekTimer: ReturnType<typeof setTimeout> | null = null;
                player.on('seeked', () => {
                    if (seekTimer) clearTimeout(seekTimer);
                    seekTimer = setTimeout(() => {
                        seekTimer = null;
                        const curSrc = videoRef.current?.src;
                        const expires = curSrc ? parseInt(new URL(curSrc).searchParams.get(SIGN_URL_EXPIRES_PARAM) || '0', 10) : 0;
                        if (expires && expires - Math.floor(Date.now() / 1000) > SIGN_URL_TTL_MARGIN) return;
                        refreshStream();
                    }, DEBOUNCE_MS);
                });
            });
        });

        return () => {
            report(true);
            window.removeEventListener('pagehide', flush);
            disposed = true;
            if (videoSnapshot) {
                if (useAuthStore.getState().user?.id === user) usePlaybackHistory.getState().saveProgress(media, videoSnapshot.currentTime || 0, videoSnapshot.duration);
            }
            if (playerRef.current) {
                playerRef.current.dispose();
                playerRef.current = null;
            }
        };
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    // 键盘快捷键：无 Ctrl 时控制播放器（音量/快进快退/播放暂停/剧场/画中画/倍速/帮助）
    useEffect(() => {
        const el = videoRef.current;
        if (!el) return;
        const handler = (e: KeyboardEvent) => {
            if (e.ctrlKey || e.metaKey || e.altKey || document.querySelector('.modal-open,.cmd-overlay')) return;
            if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement || e.target instanceof HTMLSelectElement) return;
            switch (e.key) {
                case 'ArrowUp':
                    e.preventDefault();
                    el.volume = Math.min(1, (el.volume || 0) + 0.1);
                    usePlayerSettings.getState().setVolume(el.volume);
                    showHud(`🔊 ${Math.round(el.volume * 100)}%`);
                    break;
                case 'ArrowDown':
                    e.preventDefault();
                    el.volume = Math.max(0, (el.volume || 0) - 0.1);
                    usePlayerSettings.getState().setVolume(el.volume);
                    showHud(`🔊 ${Math.round(el.volume * 100)}%`);
                    break;
                case 'ArrowLeft':
                    e.preventDefault();
                    el.currentTime = Math.max(0, el.currentTime - 5);
                    showHud(`⏪ -5s (${formatSeekTime(el.currentTime)})`);
                    break;
                case 'ArrowRight':
                    e.preventDefault();
                    el.currentTime = Math.min(el.duration || 0, el.currentTime + 5);
                    showHud(`⏩ +5s (${formatSeekTime(el.currentTime)})`);
                    break;
                case ' ':
                    e.preventDefault();
                    if (el.paused) el.play().catch(() => {});
                    else el.pause();
                    break;
                case 'm':
                case 'M':
                    e.preventDefault();
                    el.muted = !el.muted;
                    usePlayerSettings.getState().setMuted(el.muted);
                    showHud(el.muted ? '🔇' : `🔊 ${Math.round(el.volume * 100)}%`);
                    break;
                case 'Escape':
                    if (usePlayerSettings.getState().theaterMode && !document.fullscreenElement) toggleTheater();
                    break;
                case 't':
                case 'T':
                    e.preventDefault();
                    toggleTheater();
                    break;
                case 'p':
                case 'P':
                    e.preventDefault();
                    void togglePip();
                    break;
                case '[':
                case ']': {
                    e.preventDefault();
                    const rates = [0.5, 0.75, 1, 1.25, 1.5, 2, 3];
                    const cur = el.playbackRate || 1;
                    const idx = rates.indexOf(cur);
                    const nextIdx = e.key === ']' ? Math.min(rates.length - 1, (idx >= 0 ? idx : 2) + 1) : Math.max(0, (idx >= 0 ? idx : 2) - 1);
                    const nextRate = rates[nextIdx];
                    el.playbackRate = nextRate;
                    usePlayerSettings.getState().setPlaybackRate(nextRate);
                    showHud(`⚡ ${nextRate}x`);
                    break;
                }
                case '?':
                    e.preventDefault();
                    setShowShortcuts((v) => !v);
                    break;
            }
        };
        window.addEventListener('keydown', handler);
        return () => window.removeEventListener('keydown', handler);
    }, [showHud, toggleTheater, togglePip]);

    // 视频画面手势：点按后横向滑动 seek / 移动端双击暂停
    useEffect(() => {
        const videoEl = videoRef.current;
        if (!videoEl) return;

        interface DragState {
            pointerId: number;
            startX: number;
            startTime: number;
            lastTime: number;
            active: boolean;
            wasPlaying: boolean;
        }
        let dragState: DragState | null = null;
        let lastTap = 0;
        let tapTimer: number | null = null;

        const onPointerDown = (e: PointerEvent) => {
            const target = e.target as HTMLElement | null;
            if (target && target.closest?.('.vjs-control-bar, .vjs-big-play-button')) return;
            if (e.pointerType === 'mouse' && e.button !== 0) return;
            const cur = videoEl.currentTime || 0;
            dragState = {
                pointerId: e.pointerId,
                startX: e.clientX,
                startTime: cur,
                lastTime: cur,
                active: false,
                wasPlaying: !videoEl.paused
            };
            try {
                videoEl.setPointerCapture(e.pointerId);
            } catch {
                /* ignore */
            }
        };

        const onPointerMove = (e: PointerEvent) => {
            if (!dragState || e.pointerId !== dragState.pointerId) return;
            const dur = videoEl.duration;
            if (!isFinite(dur) || dur <= 0) return;
            const dx = e.clientX - dragState.startX;
            if (!dragState.active) {
                if (Math.abs(dx) < VIDEO_DRAG_SEEK_THRESHOLD) return;
                dragState.active = true;
                if (dragState.wasPlaying) videoEl.pause();
            }
            const width = videoEl.clientWidth || 1;
            const newTime = Math.min(Math.max(dragState.startTime + (dx / width) * dur, 0), dur);
            dragState.lastTime = newTime;
            setSeekOverlay({ current: newTime, duration: dur });
        };

        const onPointerUp = (e: PointerEvent) => {
            if (!dragState || e.pointerId !== dragState.pointerId) return;
            const { active, lastTime, wasPlaying } = dragState;
            dragState = null;
            try {
                videoEl.releasePointerCapture(e.pointerId);
            } catch {
                /* ignore */
            }

            if (active) {
                videoEl.currentTime = lastTime;
                setSeekOverlay(null);
                if (wasPlaying) videoEl.play().catch(() => {});
                return;
            }

            if (e.pointerType === 'mouse') return;

            const now = Date.now();
            if (now - lastTap < VIDEO_DOUBLE_CLICK_MS) {
                lastTap = 0;
                if (tapTimer !== null) {
                    window.clearTimeout(tapTimer);
                    tapTimer = null;
                }
                if (videoEl.paused) videoEl.play().catch(() => {});
                else videoEl.pause();
            } else {
                lastTap = now;
                if (tapTimer !== null) window.clearTimeout(tapTimer);
                tapTimer = window.setTimeout(() => {
                    tapTimer = null;
                    lastTap = 0;
                }, VIDEO_DOUBLE_CLICK_MS);
            }
        };

        const onPointerCancel = (e: PointerEvent) => {
            if (dragState && e.pointerId === dragState.pointerId) {
                dragState = null;
                setSeekOverlay(null);
            }
        };

        videoEl.addEventListener('pointerdown', onPointerDown);
        videoEl.addEventListener('pointermove', onPointerMove);
        videoEl.addEventListener('pointerup', onPointerUp);
        videoEl.addEventListener('pointercancel', onPointerCancel);
        return () => {
            videoEl.removeEventListener('pointerdown', onPointerDown);
            videoEl.removeEventListener('pointermove', onPointerMove);
            videoEl.removeEventListener('pointerup', onPointerUp);
            videoEl.removeEventListener('pointercancel', onPointerCancel);
        };
    }, [media.id]);

    const actionsExtra = (
        <>
            <button className="btn btn-secondary btn-sm" onClick={() => setInfo(true)}>
                {quality(media.height) || c('原画', 'Original')} · {c('媒体信息', 'Media info')}
            </button>
            {nextId && (
                <button className="btn btn-primary btn-sm" onClick={() => navigate('/view/' + nextId + '?collection=' + collection)}>
                    {c('下一集', 'Next episode')}
                </button>
            )}

            <button type="button" className={`btn btn-sm ${theaterMode ? 'btn-primary' : 'btn-secondary'}`} onClick={toggleTheater} title={`${t('view.theaterMode')} (T)`}>
                <TheaterIcon size={14} />
                {t('view.theaterMode')}
            </button>
            {document.pictureInPictureEnabled && (
                <button type="button" className="btn btn-secondary btn-sm" onClick={() => void togglePip()} title={`${t('view.pip')} (P)`}>
                    <PipIcon size={14} />
                    {t('view.pip')}
                </button>
            )}
            <button type="button" className="btn btn-secondary btn-sm" onClick={captureFrame} title={t('view.screenshot')}>
                <CameraIcon size={14} />
                {t('view.screenshot')}
            </button>
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => setShowShortcuts(true)} title={`${t('view.shortcuts')} (?)`}>
                <KeyboardIcon size={14} />
            </button>
        </>
    );

    return (
        <>
            <Modal open={info} title={c('原画与媒体信息', 'Original & metadata')} onClose={() => setInfo(false)}>
                <div className="film-metadata">
                    <p>{media.width && media.height ? media.width + ' × ' + media.height : media.mimeType}</p>
                    <PlayerMeta media={media} />
                </div>
            </Modal>
            <PlayerLayout media={media} mediaWrapperStyle={!theaterMode && portraitMaxWidth ? { maxWidth: portraitMaxWidth } : undefined} actionsExtra={actionsExtra}>
                <div className="video-gesture-wrap">
                    <video ref={videoRef} className="video-js vjs-default-skin vjs-big-play-centered" controls autoPlay={autoPlayVideo} preload="auto">
                        <source src={streamUrl} type={media.mimeType} />
                    </video>
                    {seekOverlay && (
                        <div className="video-seek-overlay">
                            <span>{formatSeekTime(seekOverlay.current)}</span>
                            <span className="seek-divider">/</span>
                            <span>{formatSeekTime(seekOverlay.duration)}</span>
                        </div>
                    )}
                    {hudText && <div className="video-hud-overlay">{hudText}</div>}
                </div>
            </PlayerLayout>

            <Modal open={showShortcuts} title={t('view.shortcutsTitle')} onClose={() => setShowShortcuts(false)} footer={null}>
                <div className="shortcuts-grid">
                    <span className="shortcut-desc">{t('view.shortcutPlayPause')}</span>
                    <span className="shortcut-keys">
                        <span className="cmd-kbd">Space</span>
                    </span>
                    <span className="shortcut-desc">{t('view.shortcutSeek')}</span>
                    <span className="shortcut-keys">
                        <span className="cmd-kbd">←</span>
                        <span className="cmd-kbd">→</span>
                    </span>
                    <span className="shortcut-desc">{t('view.shortcutVolume')}</span>
                    <span className="shortcut-keys">
                        <span className="cmd-kbd">↑</span>
                        <span className="cmd-kbd">↓</span>
                    </span>
                    <span className="shortcut-desc">{t('view.shortcutMute')}</span>
                    <span className="shortcut-keys">
                        <span className="cmd-kbd">M</span>
                    </span>
                    <span className="shortcut-desc">{t('view.shortcutSpeed')}</span>
                    <span className="shortcut-keys">
                        <span className="cmd-kbd">[</span>
                        <span className="cmd-kbd">]</span>
                    </span>
                    <span className="shortcut-desc">{t('view.theaterMode')}</span>
                    <span className="shortcut-keys">
                        <span className="cmd-kbd">T</span>
                    </span>
                    <span className="shortcut-desc">{t('view.pip')}</span>
                    <span className="shortcut-keys">
                        <span className="cmd-kbd">P</span>
                    </span>
                    <span className="shortcut-desc">{t('view.shortcutPlaylist')}</span>
                    <span className="shortcut-keys">
                        <span className="cmd-kbd">Ctrl</span>
                        <span className="cmd-kbd">←/→</span>
                    </span>
                    <span className="shortcut-desc">{t('cmd.triggerHint')}</span>
                    <span className="shortcut-keys">
                        <span className="cmd-kbd">Ctrl+K</span>
                    </span>
                </div>
            </Modal>
        </>
    );
}
