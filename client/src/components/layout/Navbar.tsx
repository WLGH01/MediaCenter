import Rail from './Rail';
import { useAuthStore } from '../../stores/auth';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Api, AUTH_REFRESH_STORAGE_KEY } from '../../api';
import { notify } from '../../utils/notify';
import Modal from '../feedback/Modal';
import { STORAGE_PREFIX } from '../../config';

export default function Navbar() {
    const { t } = useTranslation();

    const [showLogin, setShowLogin] = useState(false);
    const [loginUser, setLoginUser] = useState('');
    const [loginPass, setLoginPass] = useState('');
    const [isRegister, setIsRegister] = useState(false);
    const [rememberMe, setRememberMe] = useState(true);
    const handleAuth = async (e: React.SyntheticEvent<HTMLFormElement>) => {
        e.preventDefault();
        const action: Promise<unknown> = isRegister
            ? Api.register(loginUser, loginPass).then((data) => {
                  localStorage.setItem(STORAGE_PREFIX + 'auth', data.token);
                  if (rememberMe) localStorage.setItem(AUTH_REFRESH_STORAGE_KEY, data.refreshToken);
                  else localStorage.removeItem(AUTH_REFRESH_STORAGE_KEY);
                  useAuthStore.setState({
                      user: data.user,
                      token: data.token,
                      isLoggedIn: true,
                      isAdmin: data.user.role === 'admin',
                      ready: true
                  });
              })
            : useAuthStore.getState().login(loginUser, loginPass, rememberMe);
        await notify.promise(action, {
            loading: isRegister ? t('auth.registering') : t('auth.loggingIn'),
            success: isRegister ? t('auth.registerSuccess') : t('auth.loginSuccess'),
            toastOptions: { position: 'top-center' },
            onSuccess: () => {
                setShowLogin(false);
                setLoginUser('');
                setLoginPass('');
            }
        });
    };

    return (
        <>
            <Rail login={() => setShowLogin(true)} />
            <Modal
                open={showLogin}
                title={isRegister ? t('auth.registerTitle') : t('auth.loginTitle')}
                onClose={() => setShowLogin(false)}
                footer={
                    <div className="auth-footer">
                        <button className="btn btn-primary" type="submit" form="auth-form">
                            {isRegister ? t('auth.registerBtn') : t('auth.loginBtn')}
                        </button>
                        <button className="btn btn-secondary" type="button" onClick={() => setShowLogin(false)}>
                            {t('common.cancel')}
                        </button>
                    </div>
                }
            >
                <form id="auth-form" onSubmit={handleAuth}>
                    <div className="form-group">
                        <label>{t('common.username')}</label>
                        <input className="form-input" placeholder={t('common.username')} value={loginUser} onChange={(e) => setLoginUser(e.target.value)} autoFocus required />
                    </div>
                    <div className="form-group">
                        <label>{t('common.password')}</label>
                        <input className="form-input" type="password" placeholder={t('common.password')} value={loginPass} onChange={(e) => setLoginPass(e.target.value)} required />
                    </div>
                    <div className="form-group form-group-checkbox">
                        <label className="auth-remember">
                            <input type="checkbox" checked={rememberMe} onChange={(e) => setRememberMe(e.target.checked)} />
                            <span className="auth-remember-text">
                                <span className="auth-remember-title">{t('auth.rememberMe')}</span>
                                <span className="auth-remember-hint">{t('auth.rememberMeHint')}</span>
                            </span>
                        </label>
                    </div>
                </form>
                <div className="modal-auth-toggle">
                    {isRegister ? t('auth.hasAccount') : t('auth.noAccount')}{' '}
                    <a
                        onClick={(e) => {
                            e.preventDefault();
                            setIsRegister(!isRegister);
                        }}
                    >
                        {isRegister ? t('auth.loginNow') : t('auth.registerNow')}
                    </a>
                </div>
            </Modal>
        </>
    );
}
