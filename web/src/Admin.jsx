import React, { useCallback, useEffect, useRef, useState } from 'react';
import QRCode from 'qrcode';
import { api } from './api.js';
import { Confirm, Empty, Icon, Modal, Spinner, formatDate, formatSize, toast } from './ui.jsx';

const TABS = [
  ['overview', '概览'], ['shares', '共享文件夹'], ['users', '用户'],
  ['permissions', '权限'], ['transcode', '转码'], ['sessions', '登录会话'], ['logs', '操作日志'],
];

export default function Admin({ currentUser }) {
  const [tab, setTab] = useState('overview');
  return (
    <div className="page">
      <h2 className="page-title">管理</h2>
      <div className="tabs">
        {TABS.map(([key, label]) => (
          <button key={key} className={`tab ${tab === key ? 'active' : ''}`} onClick={() => setTab(key)}>{label}</button>
        ))}
      </div>
      {tab === 'overview' && <Overview />}
      {tab === 'shares' && <Shares />}
      {tab === 'users' && <Users currentUser={currentUser} />}
      {tab === 'permissions' && <Permissions />}
      {tab === 'transcode' && <Transcode />}
      {tab === 'sessions' && <Sessions />}
      {tab === 'logs' && <Logs />}
    </div>
  );
}

function useLoad(fn, deps = []) {
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const reload = useCallback(async () => {
    try { setData(await fn()); setError(null); }
    catch (e) { setError(e.message); }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
  useEffect(() => { reload(); }, [reload]);
  return { data, error, reload, setData };
}

function Overview() {
  const { data: stats, error } = useLoad(() => api('/admin/stats'));
  const [qr, setQr] = useState(null);
  const [selectedUrl, setSelectedUrl] = useState(null);

  useEffect(() => {
    if (!stats) return;
    const url = selectedUrl || stats.lanUrls[0] || `http://localhost:${stats.port}`;
    QRCode.toDataURL(url, { width: 220, margin: 1 }).then(setQr).catch(() => setQr(null));
  }, [stats, selectedUrl]);

  if (error) return <Empty text={error} icon="admin" />;
  if (!stats) return <Spinner />;
  const cards = [
    ['共享文件夹', stats.shares], ['用户', stats.users],
    ['文件总数', stats.files], ['总容量', formatSize(stats.totalSize)],
    ['回收站', `${stats.trashCount} 个 · ${formatSize(stats.trashSize)}`],
    ['已运行', stats.uptimeSec < 3600 ? `${Math.floor(stats.uptimeSec / 60)} 分钟` : `${(stats.uptimeSec / 3600).toFixed(1)} 小时`],
  ];
  return (
    <div>
      <div className="stat-grid">
        {cards.map(([label, value]) => (
          <div key={label} className="stat-card">
            <div className="stat-value">{value}</div>
            <div className="stat-label">{label}</div>
          </div>
        ))}
      </div>
      <div className="card qr-card">
        <div>
          <h3>家人访问地址</h3>
          <p className="muted">手机连上家里 Wi-Fi 后，扫码或在浏览器打开下面的地址即可使用。</p>
          {stats.lanUrls.length === 0 && <p className="muted">未检测到局域网地址，请检查电脑网络。</p>}
          {stats.lanUrls.map(u => (
            <div key={u} className="url-row">
              <button className={`url-chip ${((selectedUrl || stats.lanUrls[0]) === u) ? 'active' : ''}`}
                onClick={() => setSelectedUrl(u)}>{u}</button>
              <button className="btn btn-ghost btn-sm" onClick={async () => {
                try { await navigator.clipboard.writeText(u); toast('地址已复制'); }
                catch { toast('复制失败，请长按地址手动复制', 'error'); }
              }}>复制</button>
            </div>
          ))}
          <p className="muted small">版本 v{stats.version} · 数据目录 {stats.dataDir}</p>
        </div>
        {qr && <img className="qr-img" src={qr} alt="访问地址二维码" />}
      </div>
    </div>
  );
}

function Shares() {
  const { data: shares, error, reload } = useLoad(() => api('/admin/shares'));
  const [name, setName] = useState('');
  const [path, setPath] = useState('');
  const [adding, setAdding] = useState(false);
  const [removeTarget, setRemoveTarget] = useState(null);
  const [rescanning, setRescanning] = useState(null);

  const add = async (e) => {
    e.preventDefault();
    setAdding(true);
    try {
      const s = await api('/admin/shares', { method: 'POST', body: { name: name.trim(), path: path.trim() } });
      toast(`已添加共享「${s.name}」，共 ${s.fileCount} 个文件`);
      setName(''); setPath('');
      reload();
    } catch (err) { toast(err.message, 'error'); }
    finally { setAdding(false); }
  };

  if (error) return <Empty text={error} icon="folder" />;
  if (!shares) return <Spinner />;
  return (
    <div>
      <form className="card form-card" onSubmit={add}>
        <h3>添加共享文件夹</h3>
        <p className="muted">填写电脑上文件夹的完整路径，例如 <code>D:\家庭照片</code> 或 <code>E:\电影</code>。添加后会自动扫描建索引。</p>
        <div className="form-row">
          <input className="input" placeholder="显示名称（可留空）" value={name} onChange={e => setName(e.target.value)} />
          <input className="input flex2" placeholder="文件夹路径，如 D:\家庭照片" value={path}
            onChange={e => setPath(e.target.value)} required />
          <button className="btn btn-primary" disabled={adding}>{adding ? '扫描中…' : '添加'}</button>
        </div>
      </form>

      {shares.length === 0 ? <Empty text="还没有共享文件夹，先在上面添加一个吧" /> : (
        <div className="list">
          {shares.map(s => (
            <div key={s.id} className="list-row">
              <div className="list-main">
                <div className="list-title">{s.name}</div>
                <div className="list-sub">{s.path}</div>
                <div className="list-sub">
                  {s.fileCount} 个文件 · {formatSize(s.totalSize)}
                  {s.lastScanAt ? ` · 上次扫描 ${formatDate(s.lastScanAt)}` : ''}
                </div>
              </div>
              <div className="list-actions">
                <button className="btn btn-ghost btn-sm" disabled={rescanning === s.id} onClick={async () => {
                  setRescanning(s.id);
                  try {
                    const r = await api(`/admin/shares/${s.id}/rescan`, { method: 'POST' });
                    toast(`扫描完成，共 ${r.fileCount} 个文件`);
                    reload();
                  } catch (err) { toast(err.message, 'error'); }
                  finally { setRescanning(null); }
                }}>{rescanning === s.id ? '扫描中…' : '重新扫描'}</button>
                <button className="btn btn-ghost btn-sm danger-text" onClick={() => setRemoveTarget(s)}>移除</button>
              </div>
            </div>
          ))}
        </div>
      )}

      {removeTarget && (
        <Confirm
          title="移除共享"
          message={`确定移除共享「${removeTarget.name}」吗？只是取消共享，电脑上的真实文件不会被删除。`}
          confirmText="移除" danger
          onConfirm={async () => {
            await api(`/admin/shares/${removeTarget.id}`, { method: 'DELETE' });
            setRemoveTarget(null);
            toast('已移除共享');
            reload();
          }}
          onClose={() => setRemoveTarget(null)}
        />
      )}
    </div>
  );
}

function Users({ currentUser }) {
  const { data: users, error, reload } = useLoad(() => api('/admin/users'));
  const [form, setForm] = useState({ username: '', displayName: '', password: '', isAdmin: false });
  const [creating, setCreating] = useState(false);
  const [editTarget, setEditTarget] = useState(null); // {user, mode: 'rename'|'password'}
  const [editValue, setEditValue] = useState('');
  const [deleteTarget, setDeleteTarget] = useState(null);

  const create = async (e) => {
    e.preventDefault();
    setCreating(true);
    try {
      await api('/admin/users', { method: 'POST', body: form });
      toast(`已创建用户 ${form.username}`);
      setForm({ username: '', displayName: '', password: '', isAdmin: false });
      reload();
    } catch (err) { toast(err.message, 'error'); }
    finally { setCreating(false); }
  };

  const patch = async (user, body, okMsg) => {
    try {
      await api(`/admin/users/${user.id}`, { method: 'PATCH', body });
      toast(okMsg);
      reload();
    } catch (err) { toast(err.message, 'error'); }
  };

  if (error) return <Empty text={error} icon="admin" />;
  if (!users) return <Spinner />;
  return (
    <div>
      <form className="card form-card" onSubmit={create}>
        <h3>新建用户</h3>
        <div className="form-row wrap">
          <input className="input" placeholder="用户名（登录用）" value={form.username} required
            onChange={e => setForm({ ...form, username: e.target.value })} />
          <input className="input" placeholder="显示名称，如：妈妈" value={form.displayName}
            onChange={e => setForm({ ...form, displayName: e.target.value })} />
          <input className="input" type="password" placeholder="初始密码（至少 6 位）" value={form.password} required
            onChange={e => setForm({ ...form, password: e.target.value })} />
          <label className="check-label">
            <input type="checkbox" checked={form.isAdmin}
              onChange={e => setForm({ ...form, isAdmin: e.target.checked })} /> 管理员
          </label>
          <button className="btn btn-primary" disabled={creating}>{creating ? '创建中…' : '创建'}</button>
        </div>
        <p className="muted small">新用户默认无权访问任何共享，请到「权限」页为其勾选（建议只给查看 + 下载）。</p>
      </form>

      <div className="list">
        {users.map(u => (
          <div key={u.id} className="list-row">
            <div className="avatar">{(u.displayName || u.username).slice(0, 1)}</div>
            <div className="list-main">
              <div className="list-title">
                {u.displayName}
                <span className="muted"> @{u.username}</span>
                {u.isAdmin && <span className="badge">管理员</span>}
                {u.disabled && <span className="badge badge-gray">已禁用</span>}
                {u.id === currentUser.id && <span className="badge badge-blue">我</span>}
              </div>
              <div className="list-sub">
                创建于 {formatDate(u.createdAt)}
                {u.lastLoginAt ? ` · 上次登录 ${formatDate(u.lastLoginAt)}` : ' · 还没登录过'}
              </div>
            </div>
            <div className="list-actions wrap">
              <button className="btn btn-ghost btn-sm" onClick={() => { setEditTarget({ user: u, mode: 'rename' }); setEditValue(u.displayName); }}>改名</button>
              <button className="btn btn-ghost btn-sm" onClick={() => { setEditTarget({ user: u, mode: 'password' }); setEditValue(''); }}>重置密码</button>
              {u.id !== currentUser.id && (
                <>
                  <button className="btn btn-ghost btn-sm"
                    onClick={() => patch(u, { isAdmin: !u.isAdmin }, u.isAdmin ? '已取消管理员' : '已设为管理员')}>
                    {u.isAdmin ? '取消管理员' : '设为管理员'}
                  </button>
                  <button className="btn btn-ghost btn-sm"
                    onClick={() => patch(u, { disabled: !u.disabled }, u.disabled ? '已启用' : '已禁用')}>
                    {u.disabled ? '启用' : '禁用'}
                  </button>
                  <button className="btn btn-ghost btn-sm danger-text" onClick={() => setDeleteTarget(u)}>删除</button>
                </>
              )}
            </div>
          </div>
        ))}
      </div>

      {editTarget && (
        <Modal title={editTarget.mode === 'rename' ? '修改显示名称' : `重置 ${editTarget.user.displayName} 的密码`}
          onClose={() => setEditTarget(null)}>
          <form onSubmit={async (e) => {
            e.preventDefault();
            const body = editTarget.mode === 'rename' ? { displayName: editValue } : { password: editValue };
            await patch(editTarget.user, body, editTarget.mode === 'rename' ? '已修改' : '密码已重置，该用户需重新登录');
            setEditTarget(null);
          }}>
            <input className="input full" autoFocus required
              type={editTarget.mode === 'password' ? 'password' : 'text'}
              placeholder={editTarget.mode === 'password' ? '新密码（至少 6 位）' : '显示名称'}
              value={editValue} onChange={e => setEditValue(e.target.value)} />
            <div className="modal-actions">
              <button type="button" className="btn btn-ghost" onClick={() => setEditTarget(null)}>取消</button>
              <button className="btn btn-primary">保存</button>
            </div>
          </form>
        </Modal>
      )}

      {deleteTarget && (
        <Confirm
          title="删除用户"
          message={`确定删除用户「${deleteTarget.displayName}」吗？其收藏和登录会话会一并清除，文件不受影响。`}
          confirmText="删除" danger
          onConfirm={async () => {
            await api(`/admin/users/${deleteTarget.id}`, { method: 'DELETE' });
            setDeleteTarget(null);
            toast('已删除用户');
            reload();
          }}
          onClose={() => setDeleteTarget(null)}
        />
      )}
    </div>
  );
}

const PERM_FIELDS = [['view', '查看'], ['download', '下载'], ['upload', '上传'], ['delete', '删除']];
const DEFAULT_PERMS = { view: false, download: false, upload: false, delete: false };

function Permissions() {
  const { data, error, reload } = useLoad(async () => {
    const [users, shares, perms] = await Promise.all([
      api('/admin/users'), api('/admin/shares'), api('/admin/permissions'),
    ]);
    return { users: users.filter(u => !u.isAdmin), shares, perms };
  });
  const [saving, setSaving] = useState(null);

  if (error) return <Empty text={error} icon="admin" />;
  if (!data) return <Spinner />;
  if (data.users.length === 0) return <Empty text="还没有普通用户，管理员默认拥有全部权限" icon="admin" />;
  if (data.shares.length === 0) return <Empty text="还没有共享文件夹" icon="folder" />;

  const effective = (userId, shareId) => {
    const row = data.perms.find(p => p.userId === userId && p.shareId === shareId);
    return row ? { view: row.view, download: row.download, upload: row.upload, delete: row.delete } : { ...DEFAULT_PERMS };
  };

  const toggle = async (user, share, field) => {
    const cur = effective(user.id, share.id);
    const next = { ...cur, [field]: !cur[field] };
    // 查看关掉时，其它权限也一并关掉，避免出现"看不见却能删"的怪状态
    if (field === 'view' && !next.view) { next.download = false; next.upload = false; next.delete = false; }
    if (field !== 'view' && next[field]) next.view = true;
    const key = `${user.id}:${share.id}`;
    setSaving(key);
    try {
      await api('/admin/permissions', { method: 'PUT', body: { userId: user.id, shareId: share.id, ...next } });
      await reload();
    } catch (err) { toast(err.message, 'error'); }
    finally { setSaving(null); }
  };

  return (
    <div>
      <p className="muted">勾选即生效。未勾选 = 无权访问；建议家人只给「查看 + 下载」，上传和删除按需单独给。管理员始终拥有全部权限。</p>
      {data.users.map(user => (
        <div key={user.id} className="card perm-card">
          <h3>{user.displayName} <span className="muted">@{user.username}</span></h3>
          <div className="perm-table-wrap">
            <table className="perm-table">
              <thead>
                <tr><th>共享</th>{PERM_FIELDS.map(([, label]) => <th key={label}>{label}</th>)}</tr>
              </thead>
              <tbody>
                {data.shares.map(share => {
                  const eff = effective(user.id, share.id);
                  return (
                    <tr key={share.id}>
                      <td className="perm-share">{share.name}</td>
                      {PERM_FIELDS.map(([field]) => (
                        <td key={field}>
                          <input type="checkbox" className="big-check" checked={eff[field]}
                            disabled={saving === `${user.id}:${share.id}`}
                            onChange={() => toggle(user, share, field)} />
                        </td>
                      ))}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      ))}
    </div>
  );
}

const JOB_STATUS_LABELS = {
  queued: '排队中', running: '转码中', done: '已完成', error: '失败', cancelled: '已取消',
};
const jobEncoderLabel = (e) => (e === 'h264_qsv' ? '硬件加速' : e === 'libx264' ? '软件编码' : '—');

function Transcode() {
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [form, setForm] = useState(null); // 设置表单（与轮询数据分离，避免刷新覆盖正在编辑的内容）
  const [saving, setSaving] = useState(false);
  const [clearConfirm, setClearConfirm] = useState(false);
  const [cancelling, setCancelling] = useState(null);
  const formReadyRef = useRef(false);

  const reload = useCallback(async (syncForm = false) => {
    const d = await api('/admin/transcode');
    setData(d);
    setError(null);
    if (syncForm || !formReadyRef.current) {
      setForm({
        enabled: !!d.settings?.enabled,
        hwAccel: !!d.settings?.hwAccel,
        defaultQuality: d.settings?.defaultQuality || '720',
        maxCacheMB: d.settings?.maxCacheMB ?? 10240,
      });
      formReadyRef.current = true;
    }
    return d;
  }, []);

  useEffect(() => {
    let alive = true;
    reload().catch(e => { if (alive) setError(e.message); });
    // 停留在此页时每 3 秒刷新任务与缓存占用（设置表单不被覆盖）
    const timer = setInterval(() => { reload().catch(() => { /* 偶发失败保留旧数据 */ }); }, 3000);
    return () => { alive = false; clearInterval(timer); };
  }, [reload]);

  if (error && !data) return <Empty text={error} icon="video" />;
  if (!data || !form) return <Spinner />;

  const { ffmpeg, cache, jobs } = data;
  const save = async (e) => {
    e.preventDefault();
    const maxCacheMB = Number(form.maxCacheMB);
    if (!Number.isFinite(maxCacheMB) || maxCacheMB <= 0) {
      toast('缓存上限要填一个大于 0 的数字（MB）', 'error');
      return;
    }
    setSaving(true);
    try {
      const r = await api('/admin/transcode/settings', {
        method: 'PUT',
        body: {
          enabled: form.enabled,
          hwAccel: form.hwAccel,
          defaultQuality: form.defaultQuality,
          maxCacheMB: Math.round(maxCacheMB),
        },
      });
      if (r?.settings) {
        setForm({
          enabled: !!r.settings.enabled,
          hwAccel: !!r.settings.hwAccel,
          defaultQuality: r.settings.defaultQuality || '720',
          maxCacheMB: r.settings.maxCacheMB ?? Math.round(maxCacheMB),
        });
      }
      toast('转码设置已保存');
      reload().catch(() => {});
    } catch (err) { toast(err.message, 'error'); }
    finally { setSaving(false); }
  };

  return (
    <div>
      <div className="card">
        <h3>转码组件（ffmpeg）</h3>
        {ffmpeg?.available ? (
          <p>
            <span className="badge badge-ok">可用</span>
            <span className="muted"> {ffmpeg.version || ''}</span>
            {ffmpeg.path && <span className="muted small transcode-path">{ffmpeg.path}</span>}
          </p>
        ) : (
          <p className="muted">
            <span className="badge badge-warn">未安装</span>{' '}
            服务器电脑上没有可用的 ffmpeg，浏览器播不了的视频（比如 MKV、H.265）将无法转码播放。
            请在服务器电脑上安装 ffmpeg 并确保能在命令行里直接运行，然后重启本服务。原画能直接播的视频不受影响。
          </p>
        )}
        <p className="muted small">
          转码缓存占用 {formatSize(cache?.bytes || 0)} · 共 {cache?.entries || 0} 个缓存
          （上限 {data.settings?.maxCacheMB ?? '—'} MB，超限时服务端会自动清理旧缓存）。
        </p>
        <div className="transcode-actions">
          <button className="btn btn-ghost btn-sm" onClick={() => reload(true).catch(e => toast(e.message, 'error'))}>
            刷新
          </button>
          <button className="btn btn-ghost btn-sm danger-text" disabled={!cache?.entries}
            onClick={() => setClearConfirm(true)}>
            清理缓存
          </button>
        </div>
      </div>

      <form className="card form-card" onSubmit={save}>
        <h3>转码设置</h3>
        <div className="transcode-settings">
          <label className="check-label">
            <input type="checkbox" checked={form.enabled}
              onChange={e => setForm({ ...form, enabled: e.target.checked })} />
            启用转码
          </label>
          <label className="check-label">
            <input type="checkbox" checked={form.hwAccel}
              onChange={e => setForm({ ...form, hwAccel: e.target.checked })} />
            硬件加速（Intel 核显）
          </label>
          <label className="transcode-field">
            默认画质
            <select className="select" value={form.defaultQuality}
              onChange={e => setForm({ ...form, defaultQuality: e.target.value })}>
              <option value="1080">1080p</option>
              <option value="720">720p</option>
              <option value="480">480p</option>
            </select>
          </label>
          <label className="transcode-field">
            缓存上限（MB）
            <input className="input transcode-cache-input" type="number" min="1" step="1"
              value={form.maxCacheMB}
              onChange={e => setForm({ ...form, maxCacheMB: e.target.value })} />
          </label>
          <button className="btn btn-primary" disabled={saving}>{saving ? '保存中…' : '保存设置'}</button>
        </div>
        <p className="muted small">
          浏览器能直接播的视频始终原画直放，不走转码；播不了的格式会自动转码。硬件加速不可用时会自动改用软件编码。
        </p>
      </form>

      <div className="section-head">
        <h3>转码任务</h3>
        <span className="muted small">每 3 秒自动刷新</span>
      </div>
      {!jobs || jobs.length === 0 ? <Empty text="还没有转码任务" icon="video" /> : (
        <div className="list">
          {jobs.map(j => (
            <div key={j.jobId} className="list-row">
              <div className="list-main">
                <div className="list-title small">
                  {j.name || '未知文件'}
                  <span className={`badge ${j.status === 'done' ? 'badge-ok' : j.status === 'error' ? 'badge-err' : ''}`}>
                    {JOB_STATUS_LABELS[j.status] || j.status}
                  </span>
                </div>
                <div className="list-sub">
                  {j.quality}p · {jobEncoderLabel(j.encoder)}
                  {j.progress !== null && j.progress !== undefined
                    ? ` · ${Math.max(0, Math.min(100, Math.round(j.progress)))}%` : ''}
                  {j.startedAt ? ` · 开始于 ${formatDate(j.startedAt)}` : ''}
                  {j.finishedAt ? ` · 结束于 ${formatDate(j.finishedAt)}` : ''}
                </div>
                {(j.status === 'running' || j.status === 'queued')
                  && j.progress !== null && j.progress !== undefined && (
                  <div className="progress job-progress">
                    <div style={{ width: `${Math.max(0, Math.min(100, j.progress))}%` }} />
                  </div>
                )}
                {j.error && <div className="list-sub danger-text">{j.error}</div>}
              </div>
              {(j.status === 'queued' || j.status === 'running') && (
                <div className="list-actions">
                  <button className="btn btn-ghost btn-sm danger-text" disabled={cancelling === j.jobId}
                    onClick={async () => {
                      setCancelling(j.jobId);
                      try {
                        await api(`/admin/transcode/jobs/${encodeURIComponent(j.jobId)}/cancel`,
                          { method: 'POST', body: {} });
                        toast('已取消该转码任务');
                        reload().catch(() => {});
                      } catch (err) { toast(err.message, 'error'); }
                      finally { setCancelling(null); }
                    }}>
                    {cancelling === j.jobId ? '取消中…' : '取消'}
                  </button>
                </div>
              )}
            </div>
          ))}
        </div>
      )}

      {clearConfirm && (
        <Confirm
          title="清理转码缓存"
          message={`确定清理全部转码缓存吗？将释放约 ${formatSize(cache?.bytes || 0)} 空间，之后再看这些视频需要重新转码。原始视频文件不受影响。`}
          confirmText="清理" danger
          onConfirm={async () => {
            const r = await api('/admin/transcode/cache/clear', { method: 'POST', body: {} });
            setClearConfirm(false);
            toast(`缓存已清理，释放了 ${formatSize(r?.freedBytes || 0)}`);
            reload().catch(() => {});
          }}
          onClose={() => setClearConfirm(false)}
        />
      )}
    </div>
  );
}

function Sessions() {
  const { data: sessions, error, reload } = useLoad(() => api('/admin/sessions'));
  const [revokeTarget, setRevokeTarget] = useState(null);
  if (error) return <Empty text={error} icon="admin" />;
  if (!sessions) return <Spinner />;
  if (sessions.length === 0) return <Empty text="没有登录会话" icon="admin" />;
  return (
    <div className="list">
      {sessions.map(s => (
        <div key={s.id} className="list-row">
          <div className="list-main">
            <div className="list-title">
              {s.username}
              {s.current && <span className="badge badge-blue">当前设备</span>}
            </div>
            <div className="list-sub">
              登录于 {formatDate(s.createdAt)} · {s.ip || ''}
            </div>
            <div className="list-sub ellipsis" title={s.userAgent}>{s.userAgent || ''}</div>
          </div>
          <button className="btn btn-ghost btn-sm danger-text" onClick={() => setRevokeTarget(s)}>下线</button>
        </div>
      ))}
      {revokeTarget && (
        <Confirm
          title="强制下线"
          message={revokeTarget.current
            ? '这是你当前设备的会话，下线后你需要重新登录。确定吗？'
            : `确定让 ${revokeTarget.username} 的这个会话下线吗？`}
          confirmText="下线" danger
          onConfirm={async () => {
            await api(`/admin/sessions/${revokeTarget.id}`, { method: 'DELETE' });
            setRevokeTarget(null);
            toast('已下线该会话');
            reload();
          }}
          onClose={() => setRevokeTarget(null)}
        />
      )}
    </div>
  );
}

const ACTION_LABELS = {
  setup: '初始化', login: '登录', login_failed: '登录失败',
  share_add: '添加共享', share_remove: '移除共享', share_rescan: '重新扫描',
  user_create: '创建用户', user_update: '修改用户', user_delete: '删除用户',
  permission_change: '权限变更', upload: '上传', delete: '删除',
  restore: '恢复', purge: '彻底删除', session_revoke: '会话下线',
  transcode_settings: '转码设置', transcode_cache_clear: '清理转码缓存',
  transcode_start: '开始转码', transcode_cancel: '取消转码',
};

function Logs() {
  const [page, setPage] = useState(1);
  const pageSize = 30;
  const { data, error } = useLoad(
    () => api(`/admin/logs?page=${page}&pageSize=${pageSize}`), [page]);
  if (error) return <Empty text={error} icon="document" />;
  if (!data) return <Spinner />;
  const totalPages = Math.max(1, Math.ceil(data.total / pageSize));
  return (
    <div>
      <div className="list">
        {data.items.map(l => (
          <div key={l.id} className="list-row compact">
            <span className="badge badge-gray">{ACTION_LABELS[l.action] || l.action}</span>
            <div className="list-main">
              <div className="list-title small">{l.detail || ''}</div>
              <div className="list-sub">{formatDate(l.time)} · {l.username || '—'} · {l.ip || ''}</div>
            </div>
          </div>
        ))}
        {data.items.length === 0 && <Empty text="暂无日志" icon="document" />}
      </div>
      <div className="pager">
        <button className="btn btn-ghost btn-sm" disabled={page <= 1} onClick={() => setPage(page - 1)}>上一页</button>
        <span className="muted">{page} / {totalPages}（共 {data.total} 条）</span>
        <button className="btn btn-ghost btn-sm" disabled={page >= totalPages} onClick={() => setPage(page + 1)}>下一页</button>
      </div>
    </div>
  );
}
