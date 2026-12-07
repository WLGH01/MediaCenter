import { useState, useRef } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import i18n from '../i18n';
import { apiUrl } from '../api';
import { notify } from '../utils/notify';
import { useAuthStore } from '../stores/auth';
import { formatFileSize } from '../utils';
import EmptyState from '../components/feedback/EmptyState';
import { STORAGE_PREFIX } from '../config';

interface UploadTask {
    uid: string;
    file: File;
    progress: number;
    status: 'pending' | 'uploading' | 'done' | 'error';
    mediaId?: string;
    errorMsg?: string;
}

export default function UploadPage() {
    const navigate = useNavigate();
    const { t } = useTranslation();
    const auth = useAuthStore();
    const fileInputRef = useRef<HTMLInputElement>(null);
    const [tasks, setTasks] = useState<UploadTask[]>([]);
    const [uploading, setUploading] = useState(false);

    if (!auth.isLoggedIn) {
        return (
            <EmptyState
                icon="🔒"
                title={t('upload.loginRequired')}
                description={t('upload.loginRequiredHint')}
            />
        );
    }

    const addFiles = (fileList: FileList | null) => {
        if (!fileList || fileList.length === 0) return;
        const incoming: UploadTask[] = Array.from(fileList).map((f, idx) => ({
            uid: `${Date.now()}-${idx}-${f.name}`,
            file: f,
            progress: 0,
            status: 'pending'
        }));
        setTasks((prev) => [...prev, ...incoming]);
    };

    const removeTask = (uid: string) => {
        setTasks((prev) => prev.filter((item) => item.uid !== uid));
    };

    const uploadSingle = (task: UploadTask): Promise<{ ok: boolean; mediaId?: string }> => {
        return new Promise((resolve) => {
            const formData = new FormData();
            formData.append('file', task.file);

            const xhr = new XMLHttpRequest();
            xhr.open('POST', apiUrl('/media/upload'));

            const token = localStorage.getItem(STORAGE_PREFIX + 'auth');
            if (token) {
                try {
                    const parsed = JSON.parse(token);
                    xhr.setRequestHeader('Authorization', `Bearer ${parsed.token || token}`);
                } catch {
                    xhr.setRequestHeader('Authorization', `Bearer ${token}`);
                }
            }

            setTasks((prev) => prev.map((it) => (it.uid === task.uid ? { ...it, status: 'uploading', progress: 0 } : it)));

            xhr.upload.onprogress = (e) => {
                if (e.lengthComputable) {
                    const pct = Math.round((e.loaded / e.total) * 100);
                    setTasks((prev) => prev.map((it) => (it.uid === task.uid ? { ...it, progress: pct } : it)));
                }
            };

            xhr.onload = () => {
                try {
                    const data = JSON.parse(xhr.responseText);
                    if (xhr.status >= 200 && xhr.status < 300) {
                        setTasks((prev) =>
                            prev.map((it) => (it.uid === task.uid ? { ...it, status: 'done', progress: 100, mediaId: data.id } : it))
                        );
                        resolve({ ok: true, mediaId: data.id });
                    } else {
                        const raw = data?.error || 'common.loadFailed';
                        const msg = raw.includes('.') && i18n.exists(raw) ? t(raw) : raw;
                        setTasks((prev) => prev.map((it) => (it.uid === task.uid ? { ...it, status: 'error', errorMsg: msg } : it)));
                        resolve({ ok: false });
                    }
                } catch {
                    setTasks((prev) =>
                        prev.map((it) => (it.uid === task.uid ? { ...it, status: 'error', errorMsg: t('common.loadFailed') } : it))
                    );
                    resolve({ ok: false });
                }
            };

            xhr.onerror = () => {
                setTasks((prev) =>
                    prev.map((it) => (it.uid === task.uid ? { ...it, status: 'error', errorMsg: t('upload.networkError') } : it))
                );
                resolve({ ok: false });
            };

            xhr.send(formData);
        });
    };

    const handleSubmit = async (e: React.SyntheticEvent<HTMLFormElement>) => {
        e.preventDefault();
        const pending = tasks.filter((it) => it.status === 'pending' || it.status === 'error');
        if (pending.length === 0) {
            notify.error(t('upload.fileRequired'));
            return;
        }
        setUploading(true);
        let okCount = 0;
        let lastMediaId: string | undefined;
        for (const task of pending) {
            const res = await uploadSingle(task);
            if (res.ok) {
                okCount++;
                lastMediaId = res.mediaId;
            }
        }
        setUploading(false);

        if (okCount > 0) {
            notify.success(t('upload.batchSuccess', { count: okCount }));
            // 单文件上传直接跳转编辑页，保持原有快捷体验
            if (tasks.length === 1 && okCount === 1 && lastMediaId) {
                navigate('/edit/' + lastMediaId);
            }
        }
    };

    const pendingCount = tasks.filter((it) => it.status === 'pending' || it.status === 'error').length;
    const doneCount = tasks.filter((it) => it.status === 'done').length;

    return (
        <div className="form-container">
            <div className="page-header">
                <div>
                    <h1>{t('upload.title')}</h1>
                    <p>{t('upload.dropHintDetail')}</p>
                </div>
            </div>
            <div className="card">
                <form onSubmit={handleSubmit}>
                    <div
                        className="file-upload"
                        onClick={() => !uploading && fileInputRef.current?.click()}
                        onDragOver={(e) => {
                            e.preventDefault();
                            e.currentTarget.classList.add('dragover');
                        }}
                        onDragLeave={(e) => e.currentTarget.classList.remove('dragover')}
                        onDrop={(e) => {
                            e.preventDefault();
                            e.currentTarget.classList.remove('dragover');
                            if (!uploading) addFiles(e.dataTransfer.files);
                        }}
                    >
                        <input
                            ref={fileInputRef}
                            type="file"
                            multiple
                            hidden
                            onChange={(e) => {
                                addFiles(e.target.files);
                                e.target.value = '';
                            }}
                            disabled={uploading}
                        />
                        <div>
                            <div className="upload-icon">📤</div>
                            <p>{t('upload.dropHintMulti')}</p>
                            <p className="upload-hint">{t('upload.dropHintDetail')}</p>
                        </div>
                    </div>

                    {tasks.length > 0 && (
                        <div className="upload-queue">
                            <div className="upload-queue-row">
                                <span className="text-sm text-secondary">
                                    {t('upload.queueSummary', { total: tasks.length, done: doneCount })}
                                </span>
                                {!uploading && doneCount > 0 && (
                                    <button
                                        type="button"
                                        className="btn btn-ghost btn-sm"
                                        onClick={() => setTasks((prev) => prev.filter((it) => it.status !== 'done'))}
                                    >
                                        {t('upload.clearDone')}
                                    </button>
                                )}
                            </div>
                            {tasks.map((task) => (
                                <div key={task.uid} className="upload-queue-item">
                                    <div className="upload-queue-row">
                                        <span className="upload-queue-name" title={task.file.name}>{task.file.name}</span>
                                        <span className="upload-queue-meta">{formatFileSize(task.file.size)}</span>
                                        {task.status === 'done' && task.mediaId ? (
                                            <div className="flex-gap-8">
                                                <Link to={`/view/${task.mediaId}`} className="btn btn-secondary btn-sm">
                                                    {t('upload.viewBtn')}
                                                </Link>
                                                <Link to={`/edit/${task.mediaId}`} className="btn btn-ghost btn-sm">
                                                    {t('common.edit')}
                                                </Link>
                                            </div>
                                        ) : task.status === 'uploading' ? (
                                            <span className="text-xs text-secondary">{task.progress}%</span>
                                        ) : (
                                            <button
                                                type="button"
                                                className="btn btn-ghost btn-sm"
                                                disabled={uploading}
                                                onClick={() => removeTask(task.uid)}
                                            >
                                                {t('common.delete')}
                                            </button>
                                        )}
                                    </div>
                                    {task.status === 'uploading' && (
                                        <div className="progress-bar">
                                            <div className="progress-bar-fill" style={{ width: `${task.progress}%` }} />
                                        </div>
                                    )}
                                    {task.status === 'error' && task.errorMsg && (
                                        <div className="text-xs text-danger">{task.errorMsg}</div>
                                    )}
                                </div>
                            ))}
                        </div>
                    )}

                    <button className="btn btn-primary btn-lg mt-20 w-full" type="submit" disabled={uploading || pendingCount === 0}>
                        {uploading ? t('upload.uploading') : `${t('upload.uploadBtn')}${pendingCount > 1 ? ` (${pendingCount})` : ''}`}
                    </button>
                </form>
            </div>
        </div>
    );
}
