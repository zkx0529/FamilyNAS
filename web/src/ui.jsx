import React, { useEffect, useState } from 'react';
import { thumbUrl } from './api.js';

export function formatSize(bytes) {
  if (bytes === null || bytes === undefined) return '';
  if (bytes < 1024) return `${bytes} B`;
  const units = ['KB', 'MB', 'GB', 'TB'];
  let v = bytes / 1024, i = 0;
  while (v >= 1024 && i < units.length - 1) { v /= 1024; i++; }
  return `${v >= 100 ? Math.round(v) : v.toFixed(1)} ${units[i]}`;
}

export function formatDate(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  const now = new Date();
  const pad = (n) => String(n).padStart(2, '0');
  const hm = `${pad(d.getHours())}:${pad(d.getMinutes())}`;
  if (d.toDateString() === now.toDateString()) return `今天 ${hm}`;
  const yesterday = new Date(now); yesterday.setDate(now.getDate() - 1);
  if (d.toDateString() === yesterday.toDateString()) return `昨天 ${hm}`;
  if (d.getFullYear() === now.getFullYear()) return `${d.getMonth() + 1}月${d.getDate()}日 ${hm}`;
  return `${d.getFullYear()}年${d.getMonth() + 1}月${d.getDate()}日`;
}

export const CATEGORY_META = {
  video: { label: '视频', color: '#e11d48', bg: 'linear-gradient(135deg,#fb7185,#e11d48)' },
  image: { label: '图片', color: '#059669', bg: 'linear-gradient(135deg,#34d399,#059669)' },
  audio: { label: '音频', color: '#d97706', bg: 'linear-gradient(135deg,#fbbf24,#d97706)' },
  document: { label: '文档', color: '#2563eb', bg: 'linear-gradient(135deg,#60a5fa,#2563eb)' },
  recent: { label: '最近添加', color: '#7c3aed', bg: 'linear-gradient(135deg,#a78bfa,#7c3aed)' },
  favorite: { label: '收藏', color: '#db2777', bg: 'linear-gradient(135deg,#f472b6,#db2777)' },
  other: { label: '其他', color: '#64748b', bg: 'linear-gradient(135deg,#94a3b8,#64748b)' },
};

const ICON_PATHS = {
  video: 'M8 5.5v13l11-6.5z',
  image: 'M4 5a1 1 0 0 1 1-1h14a1 1 0 0 1 1 1v14a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1zm4.5 3a2 2 0 1 0 0 4 2 2 0 0 0 0-4zM5 17l4.5-5 3 3.5L15 13l4 4z',
  audio: 'M9 18V6l10-2v11.5a3.5 3.5 0 1 1-2-3.16V7.2L11 8.8V18a3.5 3.5 0 1 1-2-3.16z',
  document: 'M7 3h7l4 4v13a1 1 0 0 1-1 1H7a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1zm6 1.5V8h3.5zM9 12h6v1.6H9zm0 3.4h6V17H9z',
  recent: 'M12 3a9 9 0 1 0 9 9h-2a7 7 0 1 1-7-7v3l5-5-5-5v3a9 9 0 0 0 0 2zm-1 5h2v5l4 2.4-1 1.6-5-3z',
  favorite: 'M12 21s-7.5-4.6-10-9C.4 8.9 2.3 5 5.8 5c2 0 3.4 1.1 4.2 2.4h4C14.8 6.1 16.2 5 18.2 5c3.5 0 5.4 3.9 3.8 7-2.5 4.4-10 9-10 9z',
  other: 'M7 3h7l4 4v13a1 1 0 0 1-1 1H7a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1z',
  folder: 'M3 5a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z',
  search: 'M10 3a7 7 0 1 0 4.4 12.5l4.6 4.6 1.6-1.6-4.6-4.6A7 7 0 0 0 10 3zm0 2a5 5 0 1 1 0 10 5 5 0 0 1 0-10z',
  home: 'M12 3l9 8h-3v9h-4v-6H10v6H6v-9H3z',
  trash: 'M9 3h6l1 2h4v2H4V5h4zm-3 4h12l-1 13a1 1 0 0 1-1 1H8a1 1 0 0 1-1-1zm4 3v8h2v-8zm4 0v8h2v-8z',
  admin: 'M12 2l8 3v6c0 5-3.4 9.4-8 11-4.6-1.6-8-6-8-11V5zm0 4a3 3 0 1 0 0 6 3 3 0 0 0 0-6zm-4.5 10.2C8.6 14.8 10.2 14 12 14s3.4.8 4.5 2.2C15.3 17.3 13.8 18 12 18s-3.3-.7-4.5-1.8z',
  heart: 'M12 21s-7.5-4.6-10-9C.4 8.9 2.3 5 5.8 5c2 0 3.4 1.1 4.2 2.4h4C14.8 6.1 16.2 5 18.2 5c3.5 0 5.4 3.9 3.8 7-2.5 4.4-10 9-10 9z',
  download: 'M11 3h2v10.2l3.6-3.6L18 11l-6 6-6-6 1.4-1.4L11 13.2zm-6 15h14v3H5z',
  upload: 'M11 16V5.8L7.4 9.4 6 8l6-6 6 6-1.4 1.4L13 5.8V16zm-6 2h14v3H5z',
  close: 'M6.4 5L12 10.6 17.6 5 19 6.4 13.4 12l5.6 5.6-1.4 1.4L12 13.4 6.4 19 5 17.6 10.6 12 5 6.4z',
  chevronLeft: 'M15.5 4.5L8 12l7.5 7.5L17 18l-6-6 6-6z',
  chevronRight: 'M8.5 4.5L16 12l-7.5 7.5L7 18l6-6-6-6z',
  grid: 'M4 4h7v7H4zm9 0h7v7h-7zM4 13h7v7H4zm9 0h7v7h-7z',
  list: 'M4 6h16v2H4zm0 5h16v2H4zm0 5h16v2H4z',
  cloud: 'M7 18a5 5 0 1 1 .9-9.92A6 6 0 0 1 19.5 10 4.5 4.5 0 0 1 18 18z',
  restore: 'M12 5a7 7 0 1 1-6.32 4H3.5A9 9 0 1 0 12 3v4l-4-4 4-4z',
  logout: 'M10 3h8a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2h-8v-2h8V5h-8zm1 5v3H4v2h7v3l5-4z',
  play: 'M8 5.5v13l11-6.5z',
};

export function Icon({ name, size = 22, style }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor" style={style} aria-hidden="true">
      <path d={ICON_PATHS[name] || ICON_PATHS.other} />
    </svg>
  );
}

// 缩略图：图片/视频走 thumb 接口，失败或其它类型用分类图标兜底
export function Thumb({ file, size = '100%' }) {
  const [failed, setFailed] = useState(false);
  const canThumb = (file.category === 'image' || file.category === 'video') && !failed;
  if (canThumb) {
    return (
      <img
        className="thumb-img" loading="lazy" alt=""
        src={thumbUrl(file.shareId, file.path, 400)}
        onError={() => setFailed(true)}
        style={{ width: size, height: size }}
      />
    );
  }
  const meta = CATEGORY_META[file.isDir ? 'document' : file.category] || CATEGORY_META.other;
  return (
    <div className="thumb-icon" style={{ width: size, height: size, background: file.isDir ? 'linear-gradient(135deg,#fbbf24,#f59e0b)' : meta.bg }}>
      <Icon name={file.isDir ? 'folder' : file.category} size={34} style={{ color: '#fff' }} />
      {file.ext && !file.isDir ? <span className="thumb-ext">{file.ext.toUpperCase()}</span> : null}
    </div>
  );
}

// ---------- Toast ----------
let toastListeners = [];
let toastSeq = 0;
export function toast(message, type = 'info') {
  const t = { id: ++toastSeq, message, type };
  toastListeners.forEach(fn => fn(t));
}
export function Toaster() {
  const [items, setItems] = useState([]);
  useEffect(() => {
    const fn = (t) => {
      setItems(prev => [...prev, t]);
      setTimeout(() => setItems(prev => prev.filter(x => x.id !== t.id)), 3600);
    };
    toastListeners.push(fn);
    return () => { toastListeners = toastListeners.filter(x => x !== fn); };
  }, []);
  return (
    <div className="toaster">
      {items.map(t => <div key={t.id} className={`toast toast-${t.type}`}>{t.message}</div>)}
    </div>
  );
}

// ---------- Modal ----------
export function Modal({ title, onClose, children }) {
  useEffect(() => {
    const onKey = (e) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
  return (
    <div className="modal-mask" onClick={onClose}>
      <div className="modal" onClick={e => e.stopPropagation()}>
        <div className="modal-head">
          <h3>{title}</h3>
          <button className="icon-btn" onClick={onClose} aria-label="关闭"><Icon name="close" size={20} /></button>
        </div>
        {children}
      </div>
    </div>
  );
}

export function Confirm({ title, message, confirmText = '确定', danger = false, onConfirm, onClose }) {
  const [busy, setBusy] = useState(false);
  return (
    <Modal title={title} onClose={onClose}>
      <p className="confirm-msg">{message}</p>
      <div className="modal-actions">
        <button className="btn btn-ghost" onClick={onClose}>取消</button>
        <button
          className={`btn ${danger ? 'btn-danger' : 'btn-primary'}`} disabled={busy}
          onClick={async () => { setBusy(true); try { await onConfirm(); } finally { setBusy(false); } }}
        >{busy ? '处理中…' : confirmText}</button>
      </div>
    </Modal>
  );
}

export function Empty({ text = '这里还没有文件', icon = 'folder' }) {
  return (
    <div className="empty">
      <Icon name={icon} size={52} style={{ color: '#cbd5e1' }} />
      <p>{text}</p>
    </div>
  );
}

export function Spinner() {
  return <div className="spinner-wrap"><div className="spinner" /></div>;
}
