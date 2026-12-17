import { changeLanguage } from '../i18n';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { Moon, Sun, Monitor, MonitorPlay } from 'lucide-react';
import { useThemeStore } from '../stores/theme';
import { usePrefs, useCopy } from '../cinema';
import { useAuthStore } from '../stores/auth';
import { Api } from '../api';
import { notify } from '../utils/notify';
export default function Settings() {
    const c = useCopy(),
        { i18n } = useTranslation(),
        { pref, setPref } = useThemeStore(),
        prefs = usePrefs();
    const { user, isAdmin, logout } = useAuthStore();
    const devices = useQuery({ queryKey: ['devices', user?.id], queryFn: Api.devices, enabled: !!user });
    return (
        <main className="preferences">
            <h1>{c('设置', 'Settings')}</h1>
            <section>
                <h2>{c('外观', 'Appearance')}</h2>
                <div className="tools">
                    {(
                        [
                            ['dark', Moon, c('影院深色', 'Cinema')],
                            ['light', Sun, c('浅色', 'Light')],
                            ['system', Monitor, c('跟随系统', 'System')]
                        ] as const
                    ).map(([v, I, label]) => (
                        <button key={v} aria-pressed={pref === v} onClick={() => setPref(v)}>
                            <I size={17} />
                            {label}
                        </button>
                    ))}
                </div>
                <label>
                    {c('界面语言', 'Language')}
                    <select value={i18n.language.startsWith('en') ? 'en-US' : 'zh-CN'} onChange={(e) => changeLanguage(e.target.value)}>
                        <option value="zh-CN">简体中文</option>
                        <option value="en-US">English</option>
                    </select>
                </label>
            </section>
            <section>
                <h2>{c('高级设置', 'Advanced')}</h2>
                {(['preview', 'mixed'] as const).map((k) => (
                    <label key={k}>
                        {k === 'mixed' ? c('同时显示音频和图片', 'Include audio and images') : c('鼠标悬停时静音预览', 'Muted previews on hover')}
                        <input role="switch" checked={prefs[k]} onChange={() => prefs.toggle(k)} type="checkbox" />
                    </label>
                ))}
            </section>
            {user && (
                <section>
                    <h2>{c('账户与设备', 'Account & devices')}</h2>
                    <div className="tools">
                        <Link to="/profile">{user.username}</Link>
                        {isAdmin && <Link to="/admin">{c('管理中心', 'Manage')}</Link>}
                        <button onClick={() => logout()}>{c('退出登录', 'Sign out')}</button>
                    </div>
                    {devices.data?.devices?.map((d) => (
                        <div className="device" key={d.id}>
                            <MonitorPlay size={19} />
                            {d.name}
                            <small>{new Date(d.last_active).toLocaleDateString()}</small>
                            <button
                                onClick={async () => {
                                    await notify.run(() => Api.revoke(d.id));
                                    devices.refetch();
                                }}
                            >
                                {c('吊销', 'Revoke')}
                            </button>
                        </div>
                    ))}
                </section>
            )}
        </main>
    );
}
