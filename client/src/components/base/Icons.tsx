/**
 * 轻量内联 SVG 图标（stroke 风格，currentColor 跟随文字颜色）
 * 替代 emoji：跨平台渲染一致、可精确控制大小与颜色
 */
interface IconProps {
    size?: number;
    className?: string;
}

function svgProps(size: number, className?: string) {
    return {
        width: size,
        height: size,
        viewBox: '0 0 24 24',
        fill: 'none',
        stroke: 'currentColor',
        strokeWidth: 2,
        strokeLinecap: 'round' as const,
        strokeLinejoin: 'round' as const,
        className,
        'aria-hidden': true,
    };
}

/** 太阳（浅色） */
export function SunIcon({ size = 20, className }: IconProps) {
    return (
        <svg {...svgProps(size, className)}>
            <circle cx="12" cy="12" r="4" />
            <path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M4.93 19.07l1.41-1.41M17.66 6.34l1.41-1.41" />
        </svg>
    );
}

/** 月亮（深色） */
export function MoonIcon({ size = 20, className }: IconProps) {
    return (
        <svg {...svgProps(size, className)}>
            <path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z" />
        </svg>
    );
}

/** 显示器（跟随系统） */
export function MonitorIcon({ size = 20, className }: IconProps) {
    return (
        <svg {...svgProps(size, className)}>
            <rect x="2" y="3" width="20" height="14" rx="2" ry="2" />
            <path d="M8 21h8M12 17v4" />
        </svg>
    );
}

export function SearchIcon({ size = 18, className }: IconProps) {
    return (
        <svg {...svgProps(size, className)}>
            <circle cx="11" cy="11" r="7" />
            <path d="m21 21-4.35-4.35" />
        </svg>
    );
}

export function PlayIcon({ size = 18, className }: IconProps) {
    return (
        <svg {...svgProps(size, className)} fill="currentColor" stroke="none">
            <path d="M8 5.14v14l11-7-11-7z" />
        </svg>
    );
}

export function PlusIcon({ size = 18, className }: IconProps) {
    return (
        <svg {...svgProps(size, className)}>
            <path d="M12 5v14M5 12h14" />
        </svg>
    );
}

export function CheckIcon({ size = 18, className }: IconProps) {
    return (
        <svg {...svgProps(size, className)}>
            <path d="M20 6 9 17l-5-5" />
        </svg>
    );
}

export function GridIcon({ size = 16, className }: IconProps) {
    return (
        <svg {...svgProps(size, className)}>
            <rect x="3" y="3" width="7" height="7" rx="1.5" />
            <rect x="14" y="3" width="7" height="7" rx="1.5" />
            <rect x="3" y="14" width="7" height="7" rx="1.5" />
            <rect x="14" y="14" width="7" height="7" rx="1.5" />
        </svg>
    );
}

export function ListIcon({ size = 16, className }: IconProps) {
    return (
        <svg {...svgProps(size, className)}>
            <path d="M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01" />
        </svg>
    );
}

export function FilmIcon({ size = 18, className }: IconProps) {
    return (
        <svg {...svgProps(size, className)}>
            <rect x="2" y="4" width="20" height="16" rx="2.5" />
            <path d="M10 9.5 15 12l-5 2.5v-5z" fill="currentColor" stroke="none" />
        </svg>
    );
}

export function MusicIcon({ size = 18, className }: IconProps) {
    return (
        <svg {...svgProps(size, className)}>
            <path d="M9 18V5l12-2v13" />
            <circle cx="6" cy="18" r="3" />
            <circle cx="18" cy="16" r="3" />
        </svg>
    );
}

export function ImageIcon({ size = 18, className }: IconProps) {
    return (
        <svg {...svgProps(size, className)}>
            <rect x="3" y="3" width="18" height="18" rx="2.5" />
            <circle cx="8.5" cy="8.5" r="1.5" />
            <path d="m21 15-5-5L5 21" />
        </svg>
    );
}

export function ClockIcon({ size = 16, className }: IconProps) {
    return (
        <svg {...svgProps(size, className)}>
            <circle cx="12" cy="12" r="9" />
            <path d="M12 7v5l3 2" />
        </svg>
    );
}

export function SlidersIcon({ size = 16, className }: IconProps) {
    return (
        <svg {...svgProps(size, className)}>
            <path d="M4 21v-7M4 10V3M12 21v-9M12 8V3M20 21v-5M20 12V3M1 14h6M9 8h6M17 16h6" />
        </svg>
    );
}

export function TheaterIcon({ size = 16, className }: IconProps) {
    return (
        <svg {...svgProps(size, className)}>
            <rect x="2" y="5" width="20" height="14" rx="2" />
            <path d="M6 15h12" />
        </svg>
    );
}

export function PipIcon({ size = 16, className }: IconProps) {
    return (
        <svg {...svgProps(size, className)}>
            <rect x="2" y="4" width="20" height="16" rx="2" />
            <rect x="12" y="11" width="7" height="6" rx="1" fill="currentColor" stroke="none" />
        </svg>
    );
}

export function CameraIcon({ size = 16, className }: IconProps) {
    return (
        <svg {...svgProps(size, className)}>
            <path d="M23 19a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4l2-3h6l2 3h4a2 2 0 0 1 2 2z" />
            <circle cx="12" cy="13" r="4" />
        </svg>
    );
}

export function KeyboardIcon({ size = 16, className }: IconProps) {
    return (
        <svg {...svgProps(size, className)}>
            <rect x="2" y="5" width="20" height="14" rx="2" />
            <path d="M6 10h.01M10 10h.01M14 10h.01M18 10h.01M8 14h8" />
        </svg>
    );
}

export function ZoomInIcon({ size = 16, className }: IconProps) {
    return (
        <svg {...svgProps(size, className)}>
            <circle cx="11" cy="11" r="7" />
            <path d="m21 21-4.35-4.35M11 8v6M8 11h6" />
        </svg>
    );
}

export function ZoomOutIcon({ size = 16, className }: IconProps) {
    return (
        <svg {...svgProps(size, className)}>
            <circle cx="11" cy="11" r="7" />
            <path d="m21 21-4.35-4.35M8 11h6" />
        </svg>
    );
}

export function RotateLeftIcon({ size = 16, className }: IconProps) {
    return (
        <svg {...svgProps(size, className)}>
            <path d="M3 12a9 9 0 1 0 3-6.7L3 8" />
            <path d="M3 3v5h5" />
        </svg>
    );
}

export function RotateRightIcon({ size = 16, className }: IconProps) {
    return (
        <svg {...svgProps(size, className)}>
            <path d="M21 12a9 9 0 1 1-3-6.7L21 8" />
            <path d="M21 3v5h-5" />
        </svg>
    );
}

export function ExpandIcon({ size = 16, className }: IconProps) {
    return (
        <svg {...svgProps(size, className)}>
            <path d="M15 3h6v6M9 21H3v-6M21 3l-7 7M3 21l7-7" />
        </svg>
    );
}

export function CloseIcon({ size = 16, className }: IconProps) {
    return (
        <svg {...svgProps(size, className)}>
            <path d="M18 6 6 18M6 6l12 12" />
        </svg>
    );
}

export function TrashIcon({ size = 16, className }: IconProps) {
    return (
        <svg {...svgProps(size, className)}>
            <path d="M3 6h18M8 6V4h8v2M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6" />
        </svg>
    );
}

export function QueueAddIcon({ size = 16, className }: IconProps) {
    return (
        <svg {...svgProps(size, className)}>
            <path d="M3 6h12M3 12h12M3 18h8M18 14v6M15 17h6" />
        </svg>
    );
}
