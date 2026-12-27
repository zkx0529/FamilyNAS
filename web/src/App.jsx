import React, { useCallback, useEffect, useRef, useState } from 'react';
import { api, getToken, setToken, setUnauthorizedHandler, uploadFile } from './api.js';
import {
  CATEGORY_META, Confirm, Empty, Icon, Spinner, Thumb, Toaster,
  formatDate, formatSize, toast,
} from './ui.jsx';
import Preview from './Preview.jsx';
import Admin from './Admin.jsx';

// ---------- hash 路由 ----------
function parseHash() {
  const h = location.hash.replace(/^#\/?/, '');
  const parts = h.split('/').filter(Boolean).map(decodeURIComponent);
  if (parts[0] === 'browse' && parts[1]) {
    return { name: 'browse', shareId: parseInt(parts[1], 10), path: parts.slice(2).join('/') };
  }
  if (parts[0] === 'category' && parts[1]) return { name: 'category', cat: parts[1] };
  if (parts[0] === 'search') return { name: 'search' };
  if (parts[0] === 'trash') return { name: 'trash' };
  if (parts[0] === 'admin') return { name: 'admin' };
  return { name: 'home' };
}
function navigate(view) {
  let hash = '#/';
  if (view.name === 'browse') {
    hash = `#/browse/${view.shareId}` +
      (view.path ? '/' + view.path.split('/').map(encodeURIComponent).join('/') : '');
  } else if (view.name === 'category') hash = `#/category/${view.cat}`;
  else if (view.name !== 'home') hash = `#/${view.name}`;
  if (location.hash === hash) window.dispatchEvent(new HashChangeEvent('hashchange'));
  else location.hash = hash;
}

export default function App() {
  const [phase, setPhase] = useState('loading'); // loading | setup | login | app
  const [user, setUser] = useState(null);
  const [view, setView] = useState(parseHash);
  const [shares, setShares] = useState([]);
  const [preview, setPreview] = useState(null); // {items, index}
  const [previewNonce, setPreviewNonce] = useState(0);

  const refreshShares = useCallback(async () => {
    try { setShares(await api('/shares')); } catch { /* 401 已全局处理 */ }
  }, []);

  useEffect(() => {
    setUnauthorizedHandler(() => {
      setToken(null);
      setUser(null);
      setPhase(prev => (prev === 'app' ? 'login' : prev));
    });
    (async () => {
      try {
        const health = await api('/health');
        if (health.setupRequired) { setPhase('setup'); return; }
        if (getToken()) {
          try {
            const me = await api('/me');
            setUser(me);
            setPhase('app');
            return;
          } catch { setToken(null); }
        }
        setPhase('login');
      } catch {
        setPhase('login');
      }
    })();
  }, []);

  useEffect(() => {
    const onHash = () => setView(parseHash());
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);

  useEffect(() => { if (phase === 'app') refreshShares(); }, [phase, view.name, refreshShares]);

  const onAuthed = (token, u) => {
    setToken(token);
    setUser(u);
    setPhase('app');
    navigate({ name: 'home' });
  };

  const logout = async () => {
    try { await api('/logout', { method: 'POST' }); } catch { /* 本地清理照常 */ }
    setToken(null);
    setUser(null);
    setShares([]);
    setPhase('login');
    toast('已退出登录');
  };

  const permsOf = useCallback((shareId) => {
    if (user?.isAdmin) return { view: true, download: true, upload: true, delete: true };
    const s = shares.find(x => x.id === shareId);
    return s ? s.permissions : { view: false, download: false, upload: false, delete: false };
  }, [user, shares]);

  const openPreview = (items, index) => setPreview({ items, index });
  const onPreviewChanged = () => setPreviewNonce(n => n + 1);

  if (phase === 'loading') {
    return <div className="auth-page"><Spinner /><Toaster /></div>;
  }
  if (phase === 'setup') return <><Setup onAuthed={onAuthed} /><Toaster /></>;
  if (phase === 'login') return <><Login onAuthed={onAuthed} /><Toaster /></>;

  const navItems = [
    ['home', '首页', 'home'],
    ['search', '搜索', 'search'],
    ['trash', '回收站', 'trash'],
    ...(user.isAdmin ? [['admin', '管理', 'admin']] : []),
  ];
  const activeNav = view.name === 'browse' || view.name === 'category' ? 'home' : view.name;

  return (
    <div className="shell">
      <header className="topbar">
        <button className="logo" onClick={() => navigate({ name: 'home' })}>
          <span className="logo-icon"><Icon name="cloud" size={22} /></span>
          <span>FamilyNAS<span className="logo-sub">家庭云盘</span></span>
        </button>
        <nav className="topnav">
          {navItems.map(([name, label, icon]) => (
            <button key={name} className={`nav-item ${activeNav === name ? 'active' : ''}`}
              onClick={() => navigate({ name })}>
              <Icon name={icon} size={18} />{label}
            </button>
          ))}
        </nav>
        <div className="user-chip">
          <span className="avatar sm">{(user.displayName || user.username).slice(0, 1)}</span>
          <span className="user-name">{user.displayName}</span>
          <button className="icon-btn" onClick={logout} title="退出登录"><Icon name="logout" size={19} /></button>
        </div>
      </header>

      <main className="main">
        {view.name === 'home' && (
          <Home user={user} shares={shares} openPreview={openPreview} key={`home-${previewNonce}`} />
        )}
        {view.name === 'browse' && (
          <Browse shareId={view.shareId} path={view.path} openPreview={openPreview} key={`browse-${previewNonce}`} />
        )}
        {view.name === 'category' && (
          <Category cat={view.cat} openPreview={openPreview} key={`cat-${view.cat}-${previewNonce}`} />
        )}
        {view.name === 'search' && <Search openPreview={openPreview} key={`search-${previewNonce}`} />}
        {view.name === 'trash' && <Trash user={user} />}
        {view.name === 'admin' && (user.isAdmin
          ? <Admin currentUser={user} />
          : <Empty text="只有管理员能进入这里" icon="admin" />)}
      </main>

      <nav className="bottomnav">
        {navItems.map(([name, label, icon]) => (
          <button key={name} className={`bottomnav-item ${activeNav === name ? 'active' : ''}`}
            onClick={() => navigate({ name })}>
            <Icon name={icon} size={22} /><span>{label}</span>
          </button>
        ))}
      </nav>

      {preview && (
        <Preview
          items={preview.items} index={preview.index} permsOf={permsOf}
          onClose={() => setPreview(null)} onChanged={onPreviewChanged}
        />
      )}
      <Toaster />
    </div>
  );
}

// ---------- 初始化 / 登录 ----------
function passwordStrength(pw) {
  if (!pw) return null;
  let score = 0;
  if (pw.length >= 6) score++;
  if (pw.length >= 10) score++;
  if (/[a-zA-Z]/.test(pw) && /\d/.test(pw)) score++;
  if (/[^a-zA-Z0-9]/.test(pw)) score++;
  return ['太短了，至少 6 位', '较弱', '一般', '较强', '很强'][score];
}

function Setup({ onAuthed }) {
  const [form, setForm] = useState({ username: '', displayName: '', password: '', confirm: '' });
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const strength = passwordStrength(form.password);

  const submit = async (e) => {
    e.preventDefault();
    if (form.password.length < 6) return setError('密码至少 6 位');
    if (form.password !== form.confirm) return setError('两次输入的密码不一致');
    setBusy(true); setError('');
    try {
      const r = await api('/setup', {
        method: 'POST',
        body: { username: form.username.trim(), displayName: form.displayName.trim(), password: form.password },
      });
      toast('管理员账号已创建，欢迎使用 FamilyNAS');
      onAuthed(r.token, r.user);
    } catch (err) { setError(err.message); }
    finally { setBusy(false); }
  };

  return (
    <div className="auth-page">
      <form className="auth-card" onSubmit={submit}>
        <div className="auth-logo"><Icon name="cloud" size={34} /></div>
        <h1>欢迎使用 FamilyNAS</h1>
        <p className="muted">第一次使用，请创建管理员账号。之后可以在管理页添加家人账号和共享文件夹。</p>
        <label>用户名<input className="input full" autoFocus required placeholder="登录时用的名字，如 zhangsan"
          value={form.username} onChange={e => setForm({ ...form, username: e.target.value })} /></label>
        <label>显示名称<input className="input full" placeholder="如：爸爸（可留空）"
          value={form.displayName} onChange={e => setForm({ ...form, displayName: e.target.value })} /></label>
        <label>密码<input className="input full" type="password" required placeholder="至少 6 位"
          value={form.password} onChange={e => setForm({ ...form, password: e.target.value })} /></label>
        {strength && <div className="strength">密码强度：{strength}（建议字母+数字，10 位以上）</div>}
        <label>确认密码<input className="input full" type="password" required placeholder="再输入一次"
          value={form.confirm} onChange={e => setForm({ ...form, confirm: e.target.value })} /></label>
        {error && <div className="form-error">{error}</div>}
        <button className="btn btn-primary btn-lg full" disabled={busy}>
          {busy ? '创建中…' : '创建管理员并进入'}
        </button>
      </form>
    </div>
  );
}

function Login({ onAuthed }) {
  const [form, setForm] = useState({ username: '', password: '' });
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const submit = async (e) => {
    e.preventDefault();
    setBusy(true); setError('');
    try {
      const r = await api('/login', { method: 'POST', body: form });
      onAuthed(r.token, r.user);
    } catch (err) { setError(err.message); }
    finally { setBusy(false); }
  };

  return (
    <div className="auth-page">
      <form className="auth-card" onSubmit={submit}>
        <div className="auth-logo"><Icon name="cloud" size={34} /></div>
        <h1>FamilyNAS 家庭云盘</h1>
        <p className="muted">登录后查看家里的照片、视频和文件。</p>
        <label>用户名<input className="input full" autoFocus required autoComplete="username"
          value={form.username} onChange={e => setForm({ ...form, username: e.target.value })} /></label>
        <label>密码<input className="input full" type="password" required autoComplete="current-password"
          value={form.password} onChange={e => setForm({ ...form, password: e.target.value })} /></label>
        {error && <div className="form-error">{error}</div>}
        <button className="btn btn-primary btn-lg full" disabled={busy}>
          {busy ? '登录中…' : '登录'}
        </button>
      </form>
    </div>
  );
}

// ---------- 文件卡片 / 行 ----------
function FileCard({ file, onClick }) {
  return (
    <button className="file-card" onClick={onClick}>
      <div className="file-card-thumb">
        <Thumb file={file} />
        {file.category === 'video' && <span className="play-badge"><Icon name="play" size={16} /></span>}
        {file.favorite && <span className="fav-badge"><Icon name="heart" size={14} /></span>}
      </div>
      <div className="file-card-name" title={file.name}>{file.name}</div>
      <div className="file-card-sub">
        {file.isDir ? '文件夹' : `${formatSize(file.size)} · ${formatDate(file.mtime)}`}
      </div>
    </button>
  );
}

function FileRow({ file, onClick, showShare }) {
  return (
    <button className="file-row" onClick={onClick}>
      <div className="file-row-thumb"><Thumb file={file} /></div>
      <div className="list-main">
        <div className="list-title ellipsis">{file.name}</div>
        <div className="list-sub">
          {file.isDir ? '文件夹' : `${formatSize(file.size)} · ${formatDate(file.mtime)}`}
          {showShare && file.shareName ? ` · ${file.shareName}` : ''}
        </div>
      </div>
      {file.favorite && <span className="fav-badge inline"><Icon name="heart" size={15} /></span>}
      <Icon name="chevronRight" size={18} style={{ color: '#cbd5e1' }} />
    </button>
  );
}

// 分页无限滚动
function usePaged(fetchPage, deps) {
  const [items, setItems] = useState([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const pageRef = useRef(0);
  const loadingRef = useRef(false);
  const fetchRef = useRef(fetchPage);
  fetchRef.current = fetchPage;

  const loadMore = useCallback(async () => {
    if (loadingRef.current) return;
    loadingRef.current = true;
    setLoading(true);
    try {
      const next = pageRef.current + 1;
      const r = await fetchRef.current(next);
      pageRef.current = next;
      setTotal(r.total);
      setItems(prev => (next === 1 ? r.items : [...prev, ...r.items]));
      setError(null);
    } catch (e) { setError(e.message); }
    finally { loadingRef.current = false; setLoading(false); }
  }, []);

  useEffect(() => {
    pageRef.current = 0;
    setItems([]);
    loadMore();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);

  const sentinelRef = useRef(null);
  useEffect(() => {
    const el = sentinelRef.current;
    if (!el) return;
    const ob = new IntersectionObserver((entries) => {
      if (entries[0].isIntersecting && items.length < total) loadMore();
    }, { rootMargin: '400px' });
    ob.observe(el);
    return () => ob.disconnect();
  }, [items.length, total, loadMore]);

  return { items, total, loading, error, loadMore, sentinelRef };
}

// ---------- 首页 ----------
function Home({ user, shares, openPreview }) {
  const [counts, setCounts] = useState({});
  const [recent, setRecent] = useState([]);

  useEffect(() => {
    (async () => {
      const cats = ['video', 'image', 'audio', 'document', 'recent', 'favorite'];
      const results = await Promise.all(cats.map(async (c) => {
        try {
          const r = await api(`/category/${c}?page=1&pageSize=${c === 'recent' ? 12 : 1}`);
          return [c, r];
        } catch { return [c, { total: 0, items: [] }]; }
      }));
      const map = {};
      for (const [c, r] of results) map[c] = r.total;
      setCounts(map);
      setRecent(results.find(([c]) => c === 'recent')?.[1].items || []);
    })();
  }, []);

  return (
    <div className="page">
      <h2 className="page-title">你好，{user.displayName}</h2>
      <div className="category-grid">
        {['video', 'image', 'audio', 'document', 'recent', 'favorite'].map(cat => (
          <button key={cat} className="category-card" onClick={() => navigate({ name: 'category', cat })}>
            <span className="category-icon" style={{ background: CATEGORY_META[cat].bg }}>
              <Icon name={cat} size={26} style={{ color: '#fff' }} />
            </span>
            <span className="category-label">{CATEGORY_META[cat].label}</span>
            <span className="category-count">{counts[cat] === undefined ? '' : `${counts[cat]} 个`}</span>
          </button>
        ))}
      </div>

      {recent.length > 0 && (
        <>
          <div className="section-head">
            <h3>最近添加</h3>
            <button className="link-btn" onClick={() => navigate({ name: 'category', cat: 'recent' })}>查看全部</button>
          </div>
          <div className="recent-strip">
            {recent.map((f, i) => (
              <div key={`${f.shareId}:${f.path}`} className="recent-item">
                <FileCard file={f} onClick={() => openPreview(recent, i)} />
              </div>
            ))}
          </div>
        </>
      )}

      <div className="section-head"><h3>共享文件夹</h3></div>
      {shares.length === 0 ? (
        <Empty text={user.isAdmin ? '还没有共享文件夹，去「管理」里添加一个吧' : '管理员还没有给你开放共享文件夹'} />
      ) : (
        <div className="share-grid">
          {shares.map(s => (
            <button key={s.id} className="share-card"
              onClick={() => navigate({ name: 'browse', shareId: s.id, path: '' })}>
              <span className="share-icon"><Icon name="folder" size={28} style={{ color: '#fff' }} /></span>
              <span className="share-info">
                <span className="share-name">{s.name}</span>
                <span className="share-sub">{s.fileCount} 个文件 · {formatSize(s.totalSize)}</span>
              </span>
              <Icon name="chevronRight" size={20} style={{ color: '#cbd5e1' }} />
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

// ---------- 浏览 ----------
function Browse({ shareId, path, openPreview }) {
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [sort, setSort] = useState('name');
  const [order, setOrder] = useState('asc');
  const [mode, setMode] = useState('grid');
  const [uploads, setUploads] = useState([]);
  const fileInputRef = useRef(null);

  const load = useCallback(async () => {
    try {
      const qs = new URLSearchParams({ shareId, path, sort, order });
      setData(await api(`/browse?${qs}`));
      setError(null);
    } catch (e) { setError(e.message); }
  }, [shareId, path, sort, order]);

  useEffect(() => { load(); }, [load]);

  const doUpload = async (fileList) => {
    const files = [...fileList];
    if (!files.length) return;
    for (const file of files) {
      const entry = { name: file.name, percent: 0, done: false, error: null };
      setUploads(prev => [...prev, entry]);
      try {
        await uploadFile(shareId, path, file, (p) => {
          setUploads(prev => prev.map(u => (u === entry ? { ...u, percent: p } : u)));
        });
        setUploads(prev => prev.map(u => (u === entry ? { ...u, percent: 100, done: true } : u)));
      } catch (e) {
        setUploads(prev => prev.map(u => (u === entry ? { ...u, error: e.message } : u)));
        toast(`${file.name} 上传失败：${e.message}`, 'error');
      }
    }
    toast('上传完成');
    load();
    setTimeout(() => setUploads(prev => prev.filter(u => u.error)), 4000);
  };

  if (error) return <div className="page"><Empty text={error} /></div>;
  if (!data) return <div className="page"><Spinner /></div>;

  const crumbs = path ? path.split('/') : [];
  const filesOnly = data.entries.filter(e => !e.isDir)
    .map(e => ({ ...e, shareId, shareName: data.share.name }));
  const openEntry = (entry) => {
    if (entry.isDir) {
      navigate({ name: 'browse', shareId, path: entry.path });
    } else {
      const idx = filesOnly.findIndex(f => f.path === entry.path);
      openPreview(filesOnly, idx);
    }
  };

  return (
    <div className="page"
      onDragOver={e => { if (data.share.permissions.upload) e.preventDefault(); }}
      onDrop={e => {
        if (!data.share.permissions.upload) return;
        e.preventDefault();
        doUpload(e.dataTransfer.files);
      }}>
      <div className="breadcrumb">
        <button className="crumb" onClick={() => navigate({ name: 'home' })}>首页</button>
        <span className="crumb-sep">/</span>
        <button className={`crumb ${!path ? 'current' : ''}`}
          onClick={() => navigate({ name: 'browse', shareId, path: '' })}>{data.share.name}</button>
        {crumbs.map((c, i) => (
          <React.Fragment key={i}>
            <span className="crumb-sep">/</span>
            <button className={`crumb ${i === crumbs.length - 1 ? 'current' : ''}`}
              onClick={() => navigate({ name: 'browse', shareId, path: crumbs.slice(0, i + 1).join('/') })}>
              {c}
            </button>
          </React.Fragment>
        ))}
      </div>

      <div className="toolbar">
        <span className="muted">{data.entries.length} 项</span>
        <div className="toolbar-right">
          <select className="select" value={`${sort}:${order}`} onChange={e => {
            const [s, o] = e.target.value.split(':');
            setSort(s); setOrder(o);
          }}>
            <option value="name:asc">名称 ↑</option>
            <option value="name:desc">名称 ↓</option>
            <option value="mtime:desc">最新优先</option>
            <option value="mtime:asc">最早优先</option>
            <option value="size:desc">大小 ↓</option>
            <option value="size:asc">大小 ↑</option>
          </select>
          <button className={`icon-btn ${mode === 'grid' ? 'active' : ''}`} onClick={() => setMode('grid')} title="网格">
            <Icon name="grid" size={19} />
          </button>
          <button className={`icon-btn ${mode === 'list' ? 'active' : ''}`} onClick={() => setMode('list')} title="列表">
            <Icon name="list" size={19} />
          </button>
          {data.share.permissions.upload && (
            <>
              <input ref={fileInputRef} type="file" multiple hidden
                onChange={e => { doUpload(e.target.files); e.target.value = ''; }} />
              <button className="btn btn-primary" onClick={() => fileInputRef.current?.click()}>
                <Icon name="upload" size={17} /> 上传
              </button>
            </>
          )}
        </div>
      </div>

      {uploads.length > 0 && (
        <div className="upload-list">
          {uploads.map((u, i) => (
            <div key={i} className="upload-item">
              <span className="ellipsis">{u.name}</span>
              {u.error
                ? <span className="danger-text">{u.error}</span>
                : <span className="muted">{u.done ? '完成' : `${u.percent}%`}</span>}
              <div className="progress"><div style={{ width: `${u.percent}%` }} /></div>
            </div>
          ))}
        </div>
      )}

      {data.entries.length === 0 ? (
        <Empty text={data.share.permissions.upload ? '这个文件夹是空的，点「上传」添加文件' : '这个文件夹是空的'} />
      ) : mode === 'grid' ? (
        <div className="file-grid">
          {data.entries.map(e => (
            <FileCard key={e.path} file={{ ...e, shareId }} onClick={() => openEntry(e)} />
          ))}
        </div>
      ) : (
        <div className="list">
          {data.entries.map(e => (
            <FileRow key={e.path} file={{ ...e, shareId }} onClick={() => openEntry(e)} />
          ))}
        </div>
      )}
    </div>
  );
}

// ---------- 分类 ----------
function Category({ cat, openPreview }) {
  const [sort, setSort] = useState('mtime');
  const { items, total, loading, error, sentinelRef } = usePaged(
    (page) => api(`/category/${cat}?page=${page}&pageSize=60&sort=${sort}`),
    [cat, sort],
  );
  const meta = CATEGORY_META[cat] || CATEGORY_META.other;
  const asList = cat === 'audio' || cat === 'document';

  return (
    <div className="page">
      <div className="toolbar">
        <h2 className="page-title inline">
          <span className="category-icon sm" style={{ background: meta.bg }}>
            <Icon name={cat} size={18} style={{ color: '#fff' }} />
          </span>
          {meta.label}
          <span className="muted normal"> {total} 个</span>
        </h2>
        <select className="select" value={sort} onChange={e => setSort(e.target.value)}>
          <option value="mtime">最新优先</option>
          <option value="name">按名称</option>
          <option value="size">按大小</option>
        </select>
      </div>
      {error && <Empty text={error} icon={cat} />}
      {!error && items.length === 0 && !loading && (
        <Empty text={cat === 'favorite' ? '还没有收藏，打开文件点爱心即可收藏' : `还没有${meta.label}`} icon={cat} />
      )}
      {asList ? (
        <div className="list">
          {items.map((f, i) => (
            <FileRow key={`${f.shareId}:${f.path}`} file={f} showShare onClick={() => openPreview(items, i)} />
          ))}
        </div>
      ) : (
        <div className="file-grid">
          {items.map((f, i) => (
            <FileCard key={`${f.shareId}:${f.path}`} file={f} onClick={() => openPreview(items, i)} />
          ))}
        </div>
      )}
      <div ref={sentinelRef} />
      {loading && <Spinner />}
    </div>
  );
}

// ---------- 搜索 ----------
function Search({ openPreview }) {
  const [input, setInput] = useState('');
  const [q, setQ] = useState('');
  const [type, setType] = useState('');

  useEffect(() => {
    const t = setTimeout(() => setQ(input.trim()), 400);
    return () => clearTimeout(t);
  }, [input]);

  const { items, total, loading, error, sentinelRef } = usePaged(
    (page) => {
      const qs = new URLSearchParams({ q, page, pageSize: 60 });
      if (type) qs.set('type', type);
      return api(`/search?${qs}`);
    },
    [q, type],
  );

  const chips = [['', '全部'], ['video', '视频'], ['image', '图片'], ['audio', '音频'], ['document', '文档'], ['other', '其他']];
  return (
    <div className="page">
      <h2 className="page-title">搜索</h2>
      <div className="search-box">
        <Icon name="search" size={20} style={{ color: '#94a3b8' }} />
        <input className="search-input" autoFocus placeholder="输入文件名关键词…"
          value={input} onChange={e => setInput(e.target.value)} />
        {input && (
          <button className="icon-btn" onClick={() => setInput('')}><Icon name="close" size={18} /></button>
        )}
      </div>
      <div className="chips">
        {chips.map(([v, label]) => (
          <button key={v} className={`chip ${type === v ? 'active' : ''}`} onClick={() => setType(v)}>{label}</button>
        ))}
      </div>
      {q && <p className="muted">找到 {total} 个与「{q}」相关的文件</p>}
      {error && <Empty text={error} icon="search" />}
      {!error && q && items.length === 0 && !loading && <Empty text="没有找到，换个关键词试试" icon="search" />}
      {!q && !loading && <Empty text="输入关键词搜索所有共享文件夹" icon="search" />}
      {q && (
        <div className="list">
          {items.map((f, i) => (
            <FileRow key={`${f.shareId}:${f.path}`} file={f} showShare onClick={() => openPreview(items, i)} />
          ))}
        </div>
      )}
      <div ref={sentinelRef} />
      {loading && q && <Spinner />}
    </div>
  );
}

// ---------- 回收站 ----------
function Trash({ user }) {
  const [items, setItems] = useState(null);
  const [error, setError] = useState(null);
  const [purgeTarget, setPurgeTarget] = useState(null);

  const load = useCallback(async () => {
    try { setItems(await api('/trash')); setError(null); }
    catch (e) { setError(e.message); }
  }, []);
  useEffect(() => { load(); }, [load]);

  if (error) return <div className="page"><Empty text={error} icon="trash" /></div>;
  if (!items) return <div className="page"><Spinner /></div>;

  return (
    <div className="page">
      <h2 className="page-title">回收站</h2>
      <p className="muted">
        {user.isAdmin ? '这里是所有人删除的文件，可以恢复或彻底删除。' : '这里是你删除的文件，可以恢复到原位置。'}
      </p>
      {items.length === 0 ? <Empty text="回收站是空的" icon="trash" /> : (
        <div className="list">
          {items.map(t => (
            <div key={t.id} className="list-row">
              <div className="list-main">
                <div className="list-title ellipsis">{t.name}</div>
                <div className="list-sub">
                  原位置：{t.shareName} / {t.originalPath}
                </div>
                <div className="list-sub">
                  {formatSize(t.size)} · {t.deletedBy} 删除于 {formatDate(t.deletedAt)}
                </div>
              </div>
              <div className="list-actions">
                <button className="btn btn-ghost btn-sm" onClick={async () => {
                  try {
                    await api('/trash/restore', { method: 'POST', body: { id: t.id } });
                    toast('已恢复到原位置');
                    load();
                  } catch (e) { toast(e.message, 'error'); }
                }}><Icon name="restore" size={15} /> 恢复</button>
                {user.isAdmin && (
                  <button className="btn btn-ghost btn-sm danger-text" onClick={() => setPurgeTarget(t)}>
                    彻底删除
                  </button>
                )}
              </div>
            </div>
          ))}
        </div>
      )}
      {purgeTarget && (
        <Confirm
          title="彻底删除"
          message={`确定彻底删除「${purgeTarget.name}」吗？删除后无法恢复。`}
          confirmText="彻底删除" danger
          onConfirm={async () => {
            await api('/trash/purge', { method: 'POST', body: { id: purgeTarget.id } });
            setPurgeTarget(null);
            toast('已彻底删除');
            load();
          }}
          onClose={() => setPurgeTarget(null)}
        />
      )}
    </div>
  );
}
