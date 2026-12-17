// ── 简单内置 i18n ──
(function () {
    const lang = (navigator.language || 'zh-CN').startsWith('zh') ? 'zh-CN' : 'en-US';

    const messages = {
        'zh-CN': {
            title: '离线中 - MediaCenter',
            heading: '网络连接已断开',
            desc: '当前没有网络连接，无法访问 MediaCenter。<br>请检查网络后重试，部分已缓存的内容可能仍然可用。',
            retryBtn: '重试连接',
            waiting: '等待网络恢复...',
            online: '网络已恢复，正在重新连接...',
            offline: '网络仍处于断开状态'
        },
        'en-US': {
            title: 'Offline - MediaCenter',
            heading: 'No Internet Connection',
            desc: 'Unable to access MediaCenter while offline.<br>Please check your connection and try again. Some cached content may still be available.',
            retryBtn: 'Retry Connection',
            waiting: 'Waiting for network...',
            online: 'Network restored, reconnecting...',
            offline: 'Still offline'
        }
    };

    const m = messages[lang] || messages['zh-CN'];

    // 更新所有 data-i18n 元素
    document.querySelectorAll('[data-i18n]').forEach((el) => {
        const key = el.getAttribute('data-i18n');
        if (m[key] !== undefined) {
            if (el.tagName === 'TITLE') {
                el.textContent = m[key];
            } else {
                el.innerHTML = m[key];
            }
        }
    });
})();

// ── 在线/离线状态更新 ──
const statusEl = document.getElementById('status');

window.addEventListener('online', () => {
    statusEl.textContent = document.querySelector('[data-i18n="online"]')?.textContent || 'Network restored, reconnecting...';
    setTimeout(() => window.location.reload(), 1000);
});
window.addEventListener('offline', () => {
    statusEl.textContent = document.querySelector('[data-i18n="offline"]')?.textContent || 'Still offline';
});
