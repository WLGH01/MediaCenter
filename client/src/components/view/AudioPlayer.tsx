import { useEffect, useRef, useState } from 'react';
import { Api, resolveApiUrl } from '../../api';
import type { Media } from '../../types';
import { usePlaylistStore } from '../../stores/playlist';
import { usePlayerSettings } from '../../stores/playerSettings';
import { usePlaybackHistory } from '../../stores/playbackHistory';
import { useStreamToken } from '../../hooks/useStreamToken';
import PlayerLayout from './PlayerLayout';
import { MusicIcon } from '../base/Icons';

interface Props {
    media: Media;
}

const AUDIO_RATES = [0.75, 1, 1.25, 1.5, 2];

export default function AudioPlayer({ media }: Props) {
    const audioRef = useRef<HTMLAudioElement>(null);
    const { streamUrl } = useStreamToken(media.id, media.streamUrl);
    const savedVolume = usePlayerSettings((s) => s.volume);
    const savedMuted = usePlayerSettings((s) => s.muted);
    const savedRate = usePlayerSettings((s) => s.playbackRate);
    const [playing, setPlaying] = useState(false);

    // 应用持久化音量+静音+倍速 + 监听用户调整写回 store
    useEffect(() => {
        const audio = audioRef.current;
        if (!audio) return;
        audio.volume = savedVolume;
        audio.muted = savedMuted;
        audio.playbackRate = savedRate;

        const onVolumeChange = () => {
            const vol = audio.volume ?? 1;
            if (vol !== usePlayerSettings.getState().volume) {
                usePlayerSettings.getState().setVolume(vol);
            }
            const muted = audio.muted;
            if (muted !== usePlayerSettings.getState().muted) {
                usePlayerSettings.getState().setMuted(muted);
            }
        };
        const onPlay = () => setPlaying(true);
        const onPause = () => {
            setPlaying(false);
            usePlaybackHistory.getState().saveProgress(media, audio.currentTime, audio.duration);
        };
        audio.addEventListener('volumechange', onVolumeChange);
        audio.addEventListener('play', onPlay);
        audio.addEventListener('pause', onPause);
        return () => {
            audio.removeEventListener('volumechange', onVolumeChange);
            audio.removeEventListener('play', onPlay);
            audio.removeEventListener('pause', onPause);
        };
    }, [savedVolume, savedMuted, savedRate, media]);

    // 键盘快捷键：无 Ctrl 时控制播放器（音量/快进快退/播放暂停）
    useEffect(() => {
        const audio = audioRef.current;
        if (!audio) return;
        const handler = (e: KeyboardEvent) => {
            if (e.ctrlKey || e.metaKey) return;
            if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
            switch (e.key) {
                case 'ArrowUp':
                    e.preventDefault();
                    audio.volume = Math.min(1, (audio.volume || 0) + 0.1);
                    usePlayerSettings.getState().setVolume(audio.volume);
                    break;
                case 'ArrowDown':
                    e.preventDefault();
                    audio.volume = Math.max(0, (audio.volume || 0) - 0.1);
                    usePlayerSettings.getState().setVolume(audio.volume);
                    break;
                case 'm':
                case 'M':
                    e.preventDefault();
                    audio.muted = !audio.muted;
                    usePlayerSettings.getState().setMuted(audio.muted);
                    break;
                case 'ArrowLeft':
                    e.preventDefault();
                    audio.currentTime = Math.max(0, audio.currentTime - 5);
                    break;
                case 'ArrowRight':
                    e.preventDefault();
                    audio.currentTime = Math.min(audio.duration || 0, audio.currentTime + 5);
                    break;
                case ' ':
                    e.preventDefault();
                    if (audio.paused) audio.play().catch(() => { });
                    else audio.pause();
                    break;
            }
        };
        window.addEventListener('keydown', handler);
        return () => window.removeEventListener('keydown', handler);
    }, []);

    useEffect(() => {
        const audio = audioRef.current;
        if (!audio) return;
        let seekRefreshed = false;
        let lastSavedAt = 0;

        const onLoadedMeta = () => {
            const resume = usePlaybackHistory.getState().getResumeTime(media.id);
            if (resume > 0 && (!audio.duration || resume < audio.duration - 5)) {
                audio.currentTime = resume;
            }
        };
        const onTimeUpdate = () => {
            const now = Date.now();
            if (now - lastSavedAt < 3000) return;
            lastSavedAt = now;
            usePlaybackHistory.getState().saveProgress(media, audio.currentTime, audio.duration);
        };
        const onEnded = () => {
            setPlaying(false);
            usePlaybackHistory.getState().saveProgress(media, audio.duration || 0, audio.duration);
            const nextIdx = usePlaylistStore.getState().getNextIndex();
            if (nextIdx >= 0) {
                const item = usePlaylistStore.getState().queue[nextIdx];
                if (item && item.id === media.id) {
                    audio.currentTime = 0;
                    audio.play();
                } else if (item) {
                    usePlaylistStore.setState({ currentIndex: nextIdx });
                }
            }
        };
        const onSeeking = async () => {
            if (seekRefreshed) return;
            seekRefreshed = true;
            try {
                const data = await Api.refreshStreamToken(media.id);
                const ct = audio.currentTime;
                const wasPaused = audio.paused;
                audio.src = resolveApiUrl(data.streamUrl);
                audio.addEventListener(
                    'loadedmetadata',
                    () => {
                        audio.currentTime = ct;
                        audio.playbackRate = usePlayerSettings.getState().playbackRate;
                        if (!wasPaused) audio.play();
                    },
                    { once: true }
                );
            } catch {
                /* 刷新失败继续用旧源 */
            }
        };
        const onSeeked = () => {
            seekRefreshed = false;
        };

        audio.addEventListener('loadedmetadata', onLoadedMeta, { once: true });
        if (audio.readyState >= 1) onLoadedMeta();
        audio.addEventListener('timeupdate', onTimeUpdate);
        audio.addEventListener('ended', onEnded);
        audio.addEventListener('seeking', onSeeking);
        audio.addEventListener('seeked', onSeeked);
        return () => {
            usePlaybackHistory.getState().saveProgress(media, audio.currentTime || 0, audio.duration);
            audio.removeEventListener('timeupdate', onTimeUpdate);
            audio.removeEventListener('ended', onEnded);
            audio.removeEventListener('seeking', onSeeking);
            audio.removeEventListener('seeked', onSeeked);
        };
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [media.id, media.mimeType]);

    const changeRate = (rate: number) => {
        usePlayerSettings.getState().setPlaybackRate(rate);
        if (audioRef.current) audioRef.current.playbackRate = rate;
    };

    return (
        <PlayerLayout media={media} mediaWrapperClass="audio-card">
            <div className="audio-stage">
                <div className={`audio-disc-wrap${playing ? ' playing' : ''}`}>
                    <div className="audio-disc-glow" aria-hidden="true" />
                    <div className="audio-disc">
                        <div className="audio-disc-center">
                            <MusicIcon size={22} />
                        </div>
                    </div>
                </div>

                <div className={`audio-bars${playing ? ' playing' : ''}`} aria-hidden="true">
                    {Array.from({ length: 14 }, (_, idx) => (
                        <span
                            key={idx}
                            className="audio-bar"
                            style={{ animationDelay: `${(idx % 5) * 0.14}s` }}
                        />
                    ))}
                </div>

                <audio ref={audioRef} controls autoPlay preload="auto" className="audio-player">
                    <source src={streamUrl} type={media.mimeType} />
                </audio>

                <div className="audio-speed-row">
                    {AUDIO_RATES.map((rate) => (
                        <button
                            key={rate}
                            type="button"
                            className={`btn btn-sm ${savedRate === rate ? 'btn-primary' : 'btn-secondary'}`}
                            onClick={() => changeRate(rate)}
                        >
                            {rate}x
                        </button>
                    ))}
                </div>
            </div>
        </PlayerLayout>
    );
}
