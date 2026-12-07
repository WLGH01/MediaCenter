import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { Media } from '../../types';
import { formatDuration } from '../../utils';
import { usePlaylistStore } from '../../stores/playlist';
import { usePlayerSettings } from '../../stores/playerSettings';
import { resolveApiUrl } from '../../api';
import { IMAGE_SLIDE_INTERVAL_MS } from '../../config';
import PlayerLayout from './PlayerLayout';
import { ExpandIcon, RotateLeftIcon, RotateRightIcon, ZoomInIcon, ZoomOutIcon } from '../base/Icons';

interface Props {
    media: Media;
}

export default function ImageViewer({ media }: Props) {
    const { t } = useTranslation();
    const [countdown, setCountdown] = useState(0);
    const [zoom, setZoom] = useState(1);
    const [rotation, setRotation] = useState(0);
    const [offset, setOffset] = useState({ x: 0, y: 0 });
    const [dragging, setDragging] = useState(false);
    const stageRef = useRef<HTMLDivElement>(null);
    const dragStartRef = useRef<{ x: number; y: number; ox: number; oy: number } | null>(null);

    // 切换图片时重置缩放/旋转/位移
    useEffect(() => {
        setZoom(1);
        setRotation(0);
        setOffset({ x: 0, y: 0 });
    }, [media.id]);

    // 静态图片自动定时切换 + 倒计时
    useEffect(() => {
        const dur = usePlayerSettings.getState().staticImageDuration;
        if (dur <= 0) {
            setCountdown(0);
            return;
        }
        setCountdown(dur);
        const interval = setInterval(() => {
            setCountdown((prev) => {
                if (prev <= 1) {
                    clearInterval(interval);
                    const nextIdx = usePlaylistStore.getState().getNextIndex();
                    if (nextIdx >= 0) {
                        const item = usePlaylistStore.getState().queue[nextIdx];
                        if (item) {
                            usePlaylistStore.setState({ currentIndex: nextIdx });
                        }
                    }
                    return 0;
                }
                return prev - 1;
            });
        }, IMAGE_SLIDE_INTERVAL_MS);
        return () => clearInterval(interval);
    }, [media.id]);

    // 键盘左右方向键切换队列图片，+/- 缩放
    useEffect(() => {
        const onKeyDown = (e: KeyboardEvent) => {
            if (e.ctrlKey || e.metaKey || e.altKey) return;
            if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
            if (e.key === 'ArrowLeft') {
                const st = usePlaylistStore.getState();
                if (st.queue.length > 1) {
                    const prev = st.getPrevIndex();
                    if (prev >= 0) {
                        e.preventDefault();
                        usePlaylistStore.setState({ currentIndex: prev });
                    }
                }
            } else if (e.key === 'ArrowRight') {
                const st = usePlaylistStore.getState();
                if (st.queue.length > 1) {
                    const next = st.getManualNext();
                    if (next >= 0) {
                        e.preventDefault();
                        usePlaylistStore.setState({ currentIndex: next });
                    }
                }
            } else if (e.key === '=' || e.key === '+') {
                setZoom((z) => Math.min(5, Number((z + 0.25).toFixed(2))));
            } else if (e.key === '-') {
                setZoom((z) => Math.max(0.25, Number((z - 0.25).toFixed(2))));
            } else if (e.key === '0') {
                setZoom(1);
                setRotation(0);
                setOffset({ x: 0, y: 0 });
            }
        };
        window.addEventListener('keydown', onKeyDown);
        return () => window.removeEventListener('keydown', onKeyDown);
    }, []);

    const handleWheel = (e: React.WheelEvent) => {
        e.preventDefault();
        const delta = e.deltaY < 0 ? 0.15 : -0.15;
        setZoom((z) => {
            const next = Math.min(5, Math.max(0.25, Number((z + delta).toFixed(2))));
            if (next <= 1) setOffset({ x: 0, y: 0 });
            return next;
        });
    };

    const handlePointerDown = (e: React.PointerEvent) => {
        if (e.button !== 0) return;
        setDragging(true);
        dragStartRef.current = { x: e.clientX, y: e.clientY, ox: offset.x, oy: offset.y };
        (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    };

    const handlePointerMove = (e: React.PointerEvent) => {
        if (!dragging || !dragStartRef.current) return;
        const dx = e.clientX - dragStartRef.current.x;
        const dy = e.clientY - dragStartRef.current.y;
        setOffset({ x: dragStartRef.current.ox + dx, y: dragStartRef.current.oy + dy });
    };

    const handlePointerUp = (e: React.PointerEvent) => {
        if (!dragging) return;
        setDragging(false);
        dragStartRef.current = null;
        try { (e.currentTarget as HTMLElement).releasePointerCapture(e.pointerId); } catch { /* ignore */ }
    };

    const resetTransform = () => {
        setZoom(1);
        setRotation(0);
        setOffset({ x: 0, y: 0 });
    };

    const toggleFullscreen = () => {
        const el = stageRef.current;
        if (!el) return;
        if (document.fullscreenElement) {
            void document.exitFullscreen();
        } else {
            void el.requestFullscreen?.();
        }
    };

    return (
        <PlayerLayout
            media={media}
            mediaWrapperClass="image-wrapper"
            countdown={countdown}
            metaExtra={<>{media.duration != null && media.duration > 0 && <span>⏱️ {formatDuration(media.duration)}</span>}</>}
            actionsExtra={null}
        >
            <div
                ref={stageRef}
                className={`image-stage${dragging ? ' dragging' : ''}`}
                onWheel={handleWheel}
                onPointerDown={handlePointerDown}
                onPointerMove={handlePointerMove}
                onPointerUp={handlePointerUp}
                onPointerCancel={handlePointerUp}
                onDoubleClick={resetTransform}
            >
                <img
                    src={resolveApiUrl(media.streamUrl ?? '')}
                    alt={media.title}
                    className="image-display"
                    draggable={false}
                    style={{
                        transform: `translate(${offset.x}px, ${offset.y}px) scale(${zoom}) rotate(${rotation}deg)`
                    }}
                />
            </div>

            <div className="image-toolbar">
                <div className="image-toolbar-group">
                    <button
                        type="button"
                        className="btn btn-secondary btn-sm"
                        onClick={() => setZoom((z) => Math.max(0.25, Number((z - 0.25).toFixed(2))))}
                        title={t('view.zoomOut')}
                    >
                        <ZoomOutIcon size={14} />
                    </button>
                    <span className="image-zoom-label">{Math.round(zoom * 100)}%</span>
                    <button
                        type="button"
                        className="btn btn-secondary btn-sm"
                        onClick={() => setZoom((z) => Math.min(5, Number((z + 0.25).toFixed(2))))}
                        title={t('view.zoomIn')}
                    >
                        <ZoomInIcon size={14} />
                    </button>
                    <button
                        type="button"
                        className="btn btn-secondary btn-sm"
                        onClick={resetTransform}
                    >
                        {t('view.resetView')}
                    </button>
                </div>
                <div className="image-toolbar-group">
                    <button
                        type="button"
                        className="btn btn-secondary btn-sm"
                        onClick={() => setRotation((r) => (r - 90) % 360)}
                        title={t('view.rotateLeft')}
                    >
                        <RotateLeftIcon size={14} />
                    </button>
                    <button
                        type="button"
                        className="btn btn-secondary btn-sm"
                        onClick={() => setRotation((r) => (r + 90) % 360)}
                        title={t('view.rotateRight')}
                    >
                        <RotateRightIcon size={14} />
                    </button>
                    <button
                        type="button"
                        className="btn btn-secondary btn-sm"
                        onClick={toggleFullscreen}
                        title={t('view.fullscreen')}
                    >
                        <ExpandIcon size={14} />
                    </button>
                </div>
            </div>
        </PlayerLayout>
    );
}
