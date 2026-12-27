import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api, apiText, contentUrl } from './api.js';
import { Confirm, Icon, Thumb, formatDate, formatSize, toast } from './ui.jsx';
import VideoPlayer from './VideoPlayer.jsx';

// 极简 Markdown 渲染：先转义 HTML 再做有限替换，绝不注入原始 HTML
function renderMarkdown(text) {
  const esc = text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const lines = esc.split('\n');
  const out = [];
  let inCode = false, inList = false;
  const inline = (s) => s
    .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
    .replace(/`([^`]+)`/g, '<code>$1</code>');
  for (const line of lines) {
    if (line.trim().startsWith('```')) {
      if (inList) { out.push('</ul>'); inList = false; }
      out.push(inCode ? '</code></pre>' : '<pre><code>');
      inCode = !inCode;
      continue;
    }
    if (inCode) { out.push(line); continue; }
    const h = /^(#{1,4})\s+(.*)$/.exec(line);
    if (h) {
      if (inList) { out.push('</ul>'); inList = false; }
      out.push(`<h${h[1].length + 2}>${inline(h[2])}</h${h[1].length + 2}>`);
      continue;
    }
    const li = /^\s*[-*]\s+(.*)$/.exec(line);
    if (li) {
      if (!inList) { out.push('<ul>'); inList = true; }
      out.push(`<li>${inline(li[1])}</li>`);
      continue;
    }
    if (inList) { out.push('</ul>'); inList = false; }
    out.push(line.trim() ? `<p>${inline(line)}</p>` : '');
  }
  if (inList) out.push('</ul>');
  if (inCode) out.push('</code></pre>');
  return out.join('\n');
}

const TEXT_EXTS = ['txt', 'md', 'csv', 'log', 'json'];

export default function Preview({ items, index, permsOf, onClose, onChanged }) {
  const [cur, setCur] = useState(index);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [textContent, setTextContent] = useState(null);
  const [favOverride, setFavOverride] = useState({});
  const audioRef = useRef(null);

  const file = items[cur];
  // 同类文件之间切换（图片看图、音频连播、视频连看）
  const peers = useMemo(() => {
    if (!file) return [];
    if (['image', 'audio', 'video'].includes(file.category)) {
      return items.map((f, i) => ({ f, i })).filter(({ f }) => f.category === file.category);
    }
    return items.map((f, i) => ({ f, i }));
  }, [items, file]);
  const peerPos = peers.findIndex(p => p.i === cur);

  const go = useCallback((delta) => {
    const next = peers[peerPos + delta];
    if (next) setCur(next.i);
  }, [peers, peerPos]);

  useEffect(() => { setCur(index); }, [index]);

  useEffect(() => {
    const onKey = (e) => {
      if (e.key === 'Escape') onClose();
      // 焦点在画质/字幕下拉等表单控件上时，方向键留给控件本身
      const tag = e.target?.tagName;
      if (tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA') return;
      if (e.key === 'ArrowLeft') go(-1);
      if (e.key === 'ArrowRight') go(1);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [go, onClose]);

  useEffect(() => {
    setTextContent(null);
    if (!file || !TEXT_EXTS.includes(file.ext)) return;
    if (file.size > 2 * 1024 * 1024) { setTextContent('__TOO_BIG__'); return; }
    let alive = true;
    apiText(`/file/content?shareId=${file.shareId}&path=${encodeURIComponent(file.path)}`)
      .then(t => { if (alive) setTextContent(t); })
      .catch(() => { if (alive) setTextContent('__ERROR__'); });
    return () => { alive = false; };
  }, [file]);

  if (!file) return null;
  const perms = permsOf(file.shareId);
  const favorite = favOverride[`${file.shareId}:${file.path}`] ?? file.favorite;
  const src = contentUrl(file.shareId, file.path);

  const toggleFavorite = async () => {
    try {
      await api('/favorite', { method: 'POST', body: { shareId: file.shareId, path: file.path, favorite: !favorite } });
      setFavOverride(prev => ({ ...prev, [`${file.shareId}:${file.path}`]: !favorite }));
      onChanged?.(file, 'favorite', !favorite);
      toast(!favorite ? '已加入收藏' : '已取消收藏');
    } catch (e) { toast(e.message, 'error'); }
  };

  const doDelete = async () => {
    await api('/file/delete', { method: 'POST', body: { shareId: file.shareId, path: file.path } });
    setConfirmDelete(false);
    toast('已移入回收站');
    onChanged?.(file, 'delete');
    onClose();
  };

  let body;
  if (file.category === 'image') {
    body = <img className="preview-image" src={src} alt={file.name} />;
  } else if (file.category === 'video') {
    body = (
      <VideoPlayer key={`${file.shareId}:${file.path}`} file={file} onEnded={() => go(1)} />
    );
  } else if (file.category === 'audio') {
    body = (
      <div className="preview-audio-wrap">
        <div className="preview-audio-cover"><Thumb file={file} /></div>
        <audio key={src} ref={audioRef} className="preview-audio" src={src} controls autoPlay
          onEnded={() => go(1)} />
        {peers.length > 1 && (
          <div className="playlist">
            <div className="playlist-title">播放列表（{peers.length} 首）</div>
            {peers.map(({ f, i }, pos) => (
              <button key={`${f.shareId}:${f.path}`} className={`playlist-item ${i === cur ? 'active' : ''}`}
                onClick={() => setCur(i)}>
                <span className="playlist-idx">{i === cur ? <Icon name="play" size={14} /> : pos + 1}</span>
                <span className="playlist-name">{f.name}</span>
                <span className="playlist-size">{formatSize(f.size)}</span>
              </button>
            ))}
          </div>
        )}
      </div>
    );
  } else if (file.ext === 'pdf') {
    body = <iframe className="preview-pdf" src={src} title={file.name} />;
  } else if (TEXT_EXTS.includes(file.ext)) {
    if (textContent === null) body = <div className="preview-note">加载中…</div>;
    else if (textContent === '__TOO_BIG__') body = <div className="preview-note">文件较大，请下载后查看</div>;
    else if (textContent === '__ERROR__') body = <div className="preview-note">读取失败，请下载后查看</div>;
    else if (file.ext === 'md') {
      body = <div className="preview-text md" dangerouslySetInnerHTML={{ __html: renderMarkdown(textContent) }} />;
    } else {
      body = <pre className="preview-text">{textContent}</pre>;
    }
  } else {
    body = (
      <div className="preview-other">
        <div className="preview-other-icon"><Thumb file={file} /></div>
        <p>这类文件暂时不能在线预览</p>
        {perms.download && (
          <a className="btn btn-primary" href={contentUrl(file.shareId, file.path, true)}>
            <Icon name="download" size={18} /> 下载到本机
          </a>
        )}
      </div>
    );
  }

  return (
    <div className="preview-mask" onClick={onClose}>
      <div className="preview" onClick={e => e.stopPropagation()}>
        <div className="preview-head">
          <div className="preview-title" title={file.name}>{file.name}</div>
          <div className="preview-actions">
            <button className={`icon-btn ${favorite ? 'fav-active' : ''}`} onClick={toggleFavorite}
              title={favorite ? '取消收藏' : '收藏'}>
              <Icon name="heart" size={21} />
            </button>
            {perms.download && (
              <a className="icon-btn" href={contentUrl(file.shareId, file.path, true)} title="下载">
                <Icon name="download" size={21} />
              </a>
            )}
            {perms.delete && (
              <button className="icon-btn danger" onClick={() => setConfirmDelete(true)} title="删除">
                <Icon name="trash" size={21} />
              </button>
            )}
            <button className="icon-btn" onClick={onClose} title="关闭"><Icon name="close" size={21} /></button>
          </div>
        </div>

        <div className="preview-body">
          {peers.length > 1 && (
            <button className="preview-nav prev" onClick={() => go(-1)} disabled={peerPos <= 0} aria-label="上一个">
              <Icon name="chevronLeft" size={26} />
            </button>
          )}
          <div className="preview-content">{body}</div>
          {peers.length > 1 && (
            <button className="preview-nav next" onClick={() => go(1)} disabled={peerPos >= peers.length - 1} aria-label="下一个">
              <Icon name="chevronRight" size={26} />
            </button>
          )}
        </div>

        <div className="preview-meta">
          <span>{formatSize(file.size)}</span>
          <span>{formatDate(file.mtime)}</span>
          <span>{file.shareName}{file.path.includes('/') ? ` / ${file.path.split('/').slice(0, -1).join(' / ')}` : ''}</span>
          {peers.length > 1 && <span>{peerPos + 1} / {peers.length}</span>}
        </div>
      </div>

      {confirmDelete && (
        <Confirm
          title="删除文件"
          message={`确定要删除「${file.name}」吗？文件会移入回收站，管理员可以恢复或彻底删除。`}
          confirmText="移入回收站" danger
          onConfirm={doDelete}
          onClose={() => setConfirmDelete(false)}
        />
      )}
    </div>
  );
}
