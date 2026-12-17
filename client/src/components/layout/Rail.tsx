import { NavLink, useLocation } from 'react-router-dom';
import { useState } from 'react';
import { Home, Clapperboard, History, Bookmark, Settings2, Search, Upload, PanelLeft, UserRound, SlidersHorizontal, LogOut, Compass, ChevronRight } from 'lucide-react';
import { useAuthStore } from '../../stores/auth';
import { useCopy } from '../../cinema';
import { OPEN_COMMAND_PALETTE_EVENT } from './CommandPalette';
export default function Rail({ login }: { login: () => void }) {
    const { user, isAdmin, logout } = useAuthStore();
    const c = useCopy();
    const { pathname, search } = useLocation();
    const index = pathname === '/library' && !!new URLSearchParams(search).get('index');
    const [mini, set] = useState(localStorage.getItem('mc-mini') === '1');
    const routes = [
        ['/', Home, c('首页', 'Home')],
        ['/library', Clapperboard, c('媒体库', 'Library')],
        ['/library?index=authors', Compass, c('创作者与标签', 'Discover')],
        ['/history', History, c('观看历史', 'History')],
        ['/collections', Bookmark, c('我的收藏', 'Collections')],
        ['/settings', Settings2, c('设置', 'Settings')],
        ['/admin', SlidersHorizontal, c('管理中心', 'Manage')]
    ] as const;
    const active = (p: string) => (p.includes('?') ? index : p === '/library' ? pathname === p && !index : p === '/admin' ? pathname.startsWith(p) : pathname === p);
    const title = routes.find(([p]) => active(p))?.[2] || c('媒体中心', 'MediaCenter');
    return (
        <>
            <aside className={'rail' + (mini ? ' mini' : '')}>
                <NavLink className="brand" to="/">
                    <svg width="34" height="34" viewBox="0 0 36 36" fill="none">
                        <path d="M5 8Q5 1 11 5L31 16Q35 18 31 21L11 32Q5 35 5 28Z" fill="currentColor" />
                        <path d="M12 13L22 18.5L12 24Z" fill="#171713" />
                    </svg>
                    <strong>MediaCenter</strong>
                </NavLink>
                <nav>
                    {routes.map(([p, Icon, label], i) =>
                        i === 6 && !isAdmin ? null : (
                            <NavLink
                                key={p}
                                title={label}
                                to={p}
                                className={'rail-link nav' + i + (active(p) ? ' here' : '')}
                                onClick={(e) => {
                                    if (i === 4 && !user) {
                                        e.preventDefault();
                                        login();
                                    }
                                }}
                            >
                                <Icon size={20} />
                                <span>{label}</span>
                            </NavLink>
                        )
                    )}
                </nav>
                <div className="rail-foot">
                    <button
                        className="rail-link"
                        title={c('折叠导航', 'Toggle navigation')}
                        onClick={() => {
                            set(!mini);
                            localStorage.setItem('mc-mini', mini ? '0' : '1');
                        }}
                    >
                        <PanelLeft size={19} />
                        <span>{c('收起侧栏', 'Collapse')}</span>
                    </button>
                </div>
            </aside>
            <header className="mast">
                {pathname.startsWith('/view/') && (
                    <NavLink className="round player-home" to="/" aria-label={c('首页', 'Home')}>
                        <Home size={18} />
                    </NavLink>
                )}
                <div className="crumb">
                    {title}
                    <ChevronRight size={15} />
                </div>
                <button className="finder" onClick={() => window.dispatchEvent(new Event(OPEN_COMMAND_PALETTE_EVENT))}>
                    <Search size={18} />
                    <span>{c('搜索影片、作者或标签', 'Search videos, creators or tags')}</span>
                    <kbd>Ctrl K</kbd>
                </button>
                <div className="mast-end">
                    {user && (
                        <NavLink className="round" to="/upload" title={c('上传', 'Upload')}>
                            <Upload size={18} />
                        </NavLink>
                    )}
                    <NavLink className="round" to="/settings" title={c('设置', 'Settings')}>
                        <Settings2 size={19} />
                    </NavLink>
                    {user ? (
                        <>
                            <NavLink className="avatar" to="/profile" title={user.username}>
                                {user.username[0].toUpperCase()}
                            </NavLink>
                            <button className="round exit" title={c('退出登录', 'Sign out')} onClick={() => logout()}>
                                <LogOut size={17} />
                            </button>
                        </>
                    ) : (
                        <button className="signin" onClick={login}>
                            <UserRound size={17} />
                            {c('登录', 'Sign in')}
                        </button>
                    )}
                </div>
            </header>
        </>
    );
}
