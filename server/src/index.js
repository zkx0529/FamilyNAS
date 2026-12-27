// FamilyNAS 服务端 —— 零运行时依赖（Node >= 22.5 内置模块）
// 实现 docs/API.md 契约 v1。数据目录默认 server/data/（NAS_DATA_DIR 可覆盖）。
import http from 'node:http';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import { spawn, spawnSync } from 'node:child_process';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';

const VERSION = '2.0.1';
const SERVER_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PORT = parseInt(process.env.PORT || '8787', 10);
const DATA_DIR = process.env.NAS_DATA_DIR
  ? path.resolve(process.env.NAS_DATA_DIR)
  : path.join(SERVER_ROOT, 'data');
const PUBLIC_DIR = path.join(SERVER_ROOT, 'public');
const THUMB_DIR = path.join(DATA_DIR, 'thumbs');
const TRASH_DIR = path.join(DATA_DIR, 'trash');
const TRANSCODE_DIR = path.join(DATA_DIR, 'transcode');
const SUBTITLE_DIR = path.join(DATA_DIR, 'subtitles');
const MAX_UPLOAD = (parseFloat(process.env.NAS_MAX_UPLOAD_MB || '4096') || 4096) * 1024 * 1024;
const SESSION_TTL_MS = 30 * 24 * 3600 * 1000;
const JSON_BODY_CAP = 1024 * 1024;
const IS_WIN = process.platform === 'win32';

for (const d of [DATA_DIR, THUMB_DIR, TRASH_DIR, TRANSCODE_DIR, SUBTITLE_DIR]) fs.mkdirSync(d, { recursive: true });

// ---------- 数据库 ----------
const db = new DatabaseSync(path.join(DATA_DIR, 'nas.db'));
db.exec(`
PRAGMA journal_mode = WAL;
PRAGMA foreign_keys = ON;
CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  username TEXT NOT NULL UNIQUE,
  display_name TEXT NOT NULL,
  pass_hash TEXT NOT NULL,
  is_admin INTEGER NOT NULL DEFAULT 0,
  disabled INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  last_login_at TEXT
);
CREATE TABLE IF NOT EXISTS sessions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL UNIQUE,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  ip TEXT,
  user_agent TEXT
);
CREATE TABLE IF NOT EXISTS shares (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  path TEXT NOT NULL,
  created_at TEXT NOT NULL,
  last_scan_at TEXT
);
CREATE TABLE IF NOT EXISTS permissions (
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  share_id INTEGER NOT NULL REFERENCES shares(id) ON DELETE CASCADE,
  can_view INTEGER NOT NULL DEFAULT 1,
  can_download INTEGER NOT NULL DEFAULT 1,
  can_upload INTEGER NOT NULL DEFAULT 0,
  can_delete INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (user_id, share_id)
);
CREATE TABLE IF NOT EXISTS files (
  share_id INTEGER NOT NULL REFERENCES shares(id) ON DELETE CASCADE,
  path TEXT NOT NULL,
  name TEXT NOT NULL,
  size INTEGER NOT NULL,
  mtime_ms INTEGER NOT NULL,
  category TEXT NOT NULL,
  ext TEXT NOT NULL,
  PRIMARY KEY (share_id, path)
);
CREATE INDEX IF NOT EXISTS idx_files_cat ON files(category, mtime_ms DESC);
CREATE INDEX IF NOT EXISTS idx_files_mtime ON files(mtime_ms DESC);
CREATE TABLE IF NOT EXISTS favorites (
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  share_id INTEGER NOT NULL REFERENCES shares(id) ON DELETE CASCADE,
  path TEXT NOT NULL,
  created_at TEXT NOT NULL,
  PRIMARY KEY (user_id, share_id, path)
);
CREATE TABLE IF NOT EXISTS trash (
  id TEXT PRIMARY KEY,
  share_id INTEGER,
  share_name TEXT NOT NULL,
  original_path TEXT NOT NULL,
  name TEXT NOT NULL,
  size INTEGER NOT NULL,
  stored_rel TEXT NOT NULL,
  deleted_at TEXT NOT NULL,
  deleted_by INTEGER,
  deleted_by_name TEXT
);
CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS media_info (
  share_id INTEGER NOT NULL REFERENCES shares(id) ON DELETE CASCADE,
  path TEXT NOT NULL,
  size INTEGER NOT NULL,
  mtime_ms INTEGER NOT NULL,
  probe_json TEXT NOT NULL,
  probed_at TEXT NOT NULL,
  PRIMARY KEY (share_id, path)
);
CREATE TABLE IF NOT EXISTS logs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  time TEXT NOT NULL,
  user_id INTEGER,
  username TEXT,
  action TEXT NOT NULL,
  detail TEXT,
  ip TEXT
);
`);

// ---------- 分类 / MIME ----------
const CATEGORY_EXTS = {
  video: ['mp4', 'mkv', 'webm', 'avi', 'mov', 'm4v', 'wmv', 'flv', 'ts'],
  image: ['jpg', 'jpeg', 'png', 'gif', 'webp', 'bmp', 'svg', 'heic', 'heif', 'avif'],
  audio: ['mp3', 'flac', 'wav', 'm4a', 'aac', 'ogg', 'opus', 'wma'],
  document: ['pdf', 'txt', 'md', 'doc', 'docx', 'xls', 'xlsx', 'ppt', 'pptx', 'csv', 'rtf', 'odt', 'epub'],
};
const EXT_CATEGORY = {};
for (const [cat, exts] of Object.entries(CATEGORY_EXTS)) for (const e of exts) EXT_CATEGORY[e] = cat;

const MIME = {
  mp4: 'video/mp4', m4v: 'video/mp4', webm: 'video/webm', mkv: 'video/x-matroska',
  avi: 'video/x-msvideo', mov: 'video/quicktime', wmv: 'video/x-ms-wmv', flv: 'video/x-flv', ts: 'video/mp2t',
  jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', gif: 'image/gif', webp: 'image/webp',
  bmp: 'image/bmp', svg: 'image/svg+xml', heic: 'image/heic', heif: 'image/heif', avif: 'image/avif',
  mp3: 'audio/mpeg', flac: 'audio/flac', wav: 'audio/wav', m4a: 'audio/mp4', aac: 'audio/aac',
  ogg: 'audio/ogg', opus: 'audio/opus', wma: 'audio/x-ms-wma',
  pdf: 'application/pdf', txt: 'text/plain; charset=utf-8', md: 'text/markdown; charset=utf-8',
  csv: 'text/csv; charset=utf-8', json: 'application/json; charset=utf-8',
  doc: 'application/msword',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xls: 'application/vnd.ms-excel',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  ppt: 'application/vnd.ms-powerpoint',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  rtf: 'application/rtf', odt: 'application/vnd.oasis.opendocument.text', epub: 'application/epub+zip',
  zip: 'application/zip', '7z': 'application/x-7z-compressed', rar: 'application/vnd.rar',
  html: 'text/html; charset=utf-8', css: 'text/css; charset=utf-8', js: 'text/javascript; charset=utf-8',
  mjs: 'text/javascript; charset=utf-8', ico: 'image/x-icon', woff2: 'font/woff2', woff: 'font/woff',
  ttf: 'font/ttf', map: 'application/json', webmanifest: 'application/manifest+json',
};

function extOf(name) {
  const i = name.lastIndexOf('.');
  return i > 0 ? name.slice(i + 1).toLowerCase() : '';
}
function categoryOf(name) {
  return EXT_CATEGORY[extOf(name)] || 'other';
}
function mimeOf(name) {
  return MIME[extOf(name)] || 'application/octet-stream';
}

// 隐藏/系统文件规则：点文件（.xxx）不索引、不在 browse 显示；
// 已知系统目录不索引也不显示。其余全部照常（含 node_modules）。
const SYSTEM_DIRS = new Set(['$recycle.bin', 'system volume information', 'recycler', '$winre_backup_partition.marker']);
function isHiddenName(name) {
  return name.startsWith('.') || SYSTEM_DIRS.has(name.toLowerCase());
}

// ---------- 通用工具 ----------
const nowIso = () => new Date().toISOString();
function lanUrls() {
  // 真实局域网地址排前面（192.168/10/172.16-31），虚拟网卡/Tailscale 地址靠后；
  // 198.18.0.0/15 是代理软件的虚拟地址段，家人设备用不了，直接过滤。
  const rank = (ip) => {
    if (ip.startsWith('192.168.')) return 0;
    if (ip.startsWith('10.')) return 1;
    if (/^172\.(1[6-9]|2\d|3[01])\./.test(ip)) return 2;
    return 3;
  };
  const ips = [];
  for (const ifaces of Object.values(os.networkInterfaces())) {
    for (const it of ifaces || []) {
      if (it.family !== 'IPv4' || it.internal) continue;
      if (/^198\.1[89]\./.test(it.address)) continue;
      if (!ips.includes(it.address)) ips.push(it.address);
    }
  }
  ips.sort((a, b) => rank(a) - rank(b));
  return ips.map(ip => `http://${ip}:${PORT}`);
}
function audit(user, action, detail, ip) {
  try {
    db.prepare('INSERT INTO logs (time, user_id, username, action, detail, ip) VALUES (?,?,?,?,?,?)')
      .run(nowIso(), user?.id ?? null, user?.username ?? null, action, detail ?? null, ip ?? null);
  } catch (e) { console.error('审计日志写入失败', e); }
}

class ApiError extends Error {
  constructor(status, message, code) { super(message); this.status = status; this.code = code || 'ERROR'; }
}
const bad = (m, c = 'BAD_REQUEST') => new ApiError(400, m, c);
const forbidden = (m = '没有权限') => new ApiError(403, m, 'FORBIDDEN');
const notFound = (m = '不存在') => new ApiError(404, m, 'NOT_FOUND');
const unauthorized = (m = '请先登录') => new ApiError(401, m, 'UNAUTHORIZED');

function sendJson(res, status, obj, extraHeaders = {}) {
  const body = JSON.stringify(obj);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    ...extraHeaders,
  });
  res.end(body);
}
function securityHeaders(res) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'SAMEORIGIN');
  res.setHeader('Referrer-Policy', 'same-origin');
  res.setHeader('Content-Security-Policy',
    "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; " +
    "img-src 'self' data: blob:; media-src 'self' blob:; frame-src 'self' blob:; " +
    "object-src 'self' blob:; connect-src 'self'; font-src 'self' data:");
}

async function readJsonBody(req) {
  const chunks = [];
  let total = 0;
  for await (const chunk of req) {
    total += chunk.length;
    if (total > JSON_BODY_CAP) throw new ApiError(413, '请求内容过大', 'TOO_LARGE');
    chunks.push(chunk);
  }
  if (!total) return {};
  try { return JSON.parse(Buffer.concat(chunks).toString('utf8')); }
  catch { throw bad('请求格式不正确'); }
}

function intParam(v, def, min, max) {
  const n = parseInt(v, 10);
  if (!Number.isFinite(n)) return def;
  return Math.min(max, Math.max(min, n));
}

// ---------- 密码 / 会话 ----------
function hashPassword(password) {
  const salt = crypto.randomBytes(16);
  const hash = crypto.scryptSync(password, salt, 64);
  return `scrypt$${salt.toString('hex')}$${hash.toString('hex')}`;
}
function verifyPassword(password, stored) {
  try {
    const [, saltHex, hashHex] = stored.split('$');
    const expected = Buffer.from(hashHex, 'hex');
    const actual = crypto.scryptSync(password, Buffer.from(saltHex, 'hex'), expected.length);
    return crypto.timingSafeEqual(actual, expected);
  } catch { return false; }
}
const tokenHash = (t) => crypto.createHash('sha256').update(t).digest('hex');

function createSession(user, req) {
  const token = crypto.randomBytes(32).toString('base64url');
  const now = Date.now();
  db.prepare('INSERT INTO sessions (user_id, token_hash, created_at, expires_at, ip, user_agent) VALUES (?,?,?,?,?,?)')
    .run(user.id, tokenHash(token), new Date(now).toISOString(),
      new Date(now + SESSION_TTL_MS).toISOString(),
      req.socket.remoteAddress || null, (req.headers['user-agent'] || '').slice(0, 300));
  return token;
}
function sessionCookie(token) {
  return `nas_session=${token}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${SESSION_TTL_MS / 1000}`;
}
function publicUser(u) {
  return { id: u.id, username: u.username, displayName: u.display_name, isAdmin: !!u.is_admin };
}

// 鉴权：写操作只认 Bearer；GET content/thumb 额外认 cookie（allowCookie=true 时）
function authenticate(req, { allowCookie = false } = {}) {
  let token = null;
  const auth = req.headers.authorization || '';
  if (auth.startsWith('Bearer ')) token = auth.slice(7).trim();
  if (!token && allowCookie && req.headers.cookie) {
    for (const part of req.headers.cookie.split(';')) {
      const [k, ...rest] = part.trim().split('=');
      if (k === 'nas_session') token = rest.join('=');
    }
  }
  if (!token) throw unauthorized();
  const row = db.prepare(
    `SELECT s.id AS session_id, s.expires_at, u.* FROM sessions s JOIN users u ON u.id = s.user_id
     WHERE s.token_hash = ?`).get(tokenHash(token));
  if (!row) throw unauthorized('登录已失效，请重新登录');
  if (Date.parse(row.expires_at) < Date.now()) {
    db.prepare('DELETE FROM sessions WHERE id = ?').run(row.session_id);
    throw unauthorized('登录已过期，请重新登录');
  }
  if (row.disabled) throw unauthorized('账号已被禁用');
  row.sessionId = row.session_id;
  return row;
}
function requireAdmin(user) {
  if (!user.is_admin) throw forbidden('需要管理员权限');
}

// ---------- 权限 ----------
// 安全默认：没有显式权限记录 = 无权访问。管理员在后台为家人勾选，
// 建议只给「查看 + 下载」，上传/删除按需单独给。
const DEFAULT_PERMS = { view: false, download: false, upload: false, delete: false };
function getPerms(user, shareId) {
  if (user.is_admin) return { view: true, download: true, upload: true, delete: true };
  const row = db.prepare('SELECT * FROM permissions WHERE user_id = ? AND share_id = ?').get(user.id, shareId);
  if (!row) return { ...DEFAULT_PERMS };
  return { view: !!row.can_view, download: !!row.can_download, upload: !!row.can_upload, delete: !!row.can_delete };
}
function viewableShareIds(user) {
  const shares = db.prepare('SELECT id FROM shares').all();
  return shares.map(s => s.id).filter(id => getPerms(user, id).view);
}
function getShareOr404(shareId) {
  const id = parseInt(shareId, 10);
  if (!Number.isFinite(id)) throw bad('共享参数不正确');
  const share = db.prepare('SELECT * FROM shares WHERE id = ?').get(id);
  if (!share) throw notFound('共享不存在');
  return share;
}
function requirePerm(user, share, perm) {
  const perms = getPerms(user, share.id);
  if (!perms[perm]) throw forbidden('没有该操作的权限');
  return perms;
}

// ---------- 路径安全 ----------
// 相对路径校验：拒绝绝对路径、盘符、反斜杠、.. 与 . 段、空段、NUL
function validateRelPath(p) {
  if (p === undefined || p === null) return '';
  if (typeof p !== 'string') throw bad('路径不正确');
  if (p === '') return '';
  if (p.includes('\0') || p.includes('\\')) throw bad('路径不正确');
  if (p.startsWith('/') || /^[a-zA-Z]:/.test(p)) throw bad('路径不正确');
  const segs = p.split('/');
  for (const s of segs) {
    if (s === '' || s === '.' || s === '..') throw bad('路径不正确');
  }
  return segs.join('/');
}
const realRootCache = new Map(); // shareId -> realpath
function shareRealRoot(share) {
  let root = realRootCache.get(share.id);
  if (!root) {
    try { root = fs.realpathSync(share.path); } catch { root = path.resolve(share.path); }
    realRootCache.set(share.id, root);
  }
  return root;
}
function isInside(root, target) {
  const r = IS_WIN ? root.toLowerCase() : root;
  const t = IS_WIN ? target.toLowerCase() : target;
  return t === r || t.startsWith(r + path.sep);
}
// 解析共享内相对路径 -> 绝对路径；做字符串包含 + realpath（符号链接）双重校验。
// mustExist=false 时校验其父目录的 realpath（上传/恢复目标）。
function resolveInShare(share, rel, { mustExist = true } = {}) {
  const clean = validateRelPath(rel);
  const root = shareRealRoot(share);
  const abs = clean ? path.join(root, ...clean.split('/')) : root;
  if (!isInside(root, path.resolve(abs))) throw forbidden('路径超出共享范围');
  const checkTarget = mustExist ? abs : path.dirname(abs);
  let real;
  try { real = fs.realpathSync(checkTarget); }
  catch { throw notFound('文件或目录不存在'); }
  if (!isInside(root, real)) throw forbidden('路径超出共享范围');
  return { abs, rel: clean, root };
}
function sanitizeFilename(name) {
  if (typeof name !== 'string') throw bad('文件名不正确');
  let n = name.split(/[\\/]/).pop() || '';
  n = n.replace(/[\0-\x1f\x7f<>:"|?*]/g, '_').trim().replace(/[. ]+$/, '');
  if (!n || n === '.' || n === '..') throw bad('文件名不正确');
  if (n.length > 200) {
    const ext = extOf(n);
    n = n.slice(0, 200 - (ext ? ext.length + 1 : 0)) + (ext ? '.' + ext : '');
  }
  return n;
}
async function uniquePath(dirAbs, name) {
  const ext = path.extname(name);
  const base = ext ? name.slice(0, -ext.length) : name;
  let candidate = name;
  for (let i = 1; ; i++) {
    try { await fsp.access(path.join(dirAbs, candidate)); }
    catch { return candidate; }
    candidate = `${base} (${i})${ext}`;
  }
}

// ---------- 索引扫描 ----------
const scanning = new Set();
const scanQueued = new Set();
const watchers = new Map();

async function walkShare(share, rows) {
  const root = shareRealRoot(share);
  async function walk(dirAbs, rel) {
    let entries;
    try { entries = await fsp.readdir(dirAbs, { withFileTypes: true }); }
    catch { return; }
    for (const e of entries) {
      if (isHiddenName(e.name)) continue;
      const childAbs = path.join(dirAbs, e.name);
      const childRel = rel ? `${rel}/${e.name}` : e.name;
      try {
        if (e.isDirectory()) {
          await walk(childAbs, childRel);
        } else if (e.isFile() || e.isSymbolicLink()) {
          const st = await fsp.stat(childAbs); // 跟随链接
          if (st.isDirectory()) continue; // 链接目录不递归，防环路/逃逸
          if (!st.isFile()) continue;
          if (e.isSymbolicLink()) {
            const real = await fsp.realpath(childAbs);
            if (!isInside(root, real)) continue; // 指向共享外的链接不索引
          }
          rows.push({
            share_id: share.id, path: childRel, name: e.name, size: st.size,
            mtime_ms: Math.round(st.mtimeMs), category: categoryOf(e.name), ext: extOf(e.name),
          });
        }
      } catch { /* 单个文件读不到就跳过，不中断整次扫描 */ }
    }
  }
  await walk(root, '');
}

async function scanShare(share) {
  if (scanning.has(share.id)) { scanQueued.add(share.id); return; }
  scanning.add(share.id);
  try {
    const rows = [];
    await walkShare(share, rows);
    const insert = db.prepare(
      'INSERT OR REPLACE INTO files (share_id, path, name, size, mtime_ms, category, ext) VALUES (?,?,?,?,?,?,?)');
    db.exec('BEGIN');
    try {
      db.prepare('DELETE FROM files WHERE share_id = ?').run(share.id);
      for (const r of rows) insert.run(r.share_id, r.path, r.name, r.size, r.mtime_ms, r.category, r.ext);
      db.prepare('UPDATE shares SET last_scan_at = ? WHERE id = ?').run(nowIso(), share.id);
      db.exec('COMMIT');
    } catch (e) { db.exec('ROLLBACK'); throw e; }
  } finally {
    scanning.delete(share.id);
    if (scanQueued.delete(share.id)) {
      const fresh = db.prepare('SELECT * FROM shares WHERE id = ?').get(share.id);
      if (fresh) scanShare(fresh).catch(err => console.error('扫描失败', err));
    }
  }
}

function indexOneFile(share, rel, st) {
  const name = rel.split('/').pop();
  db.prepare('INSERT OR REPLACE INTO files (share_id, path, name, size, mtime_ms, category, ext) VALUES (?,?,?,?,?,?,?)')
    .run(share.id, rel, name, st.size, Math.round(st.mtimeMs), categoryOf(name), extOf(name));
}
function unindexFile(shareId, rel) {
  db.prepare('DELETE FROM files WHERE share_id = ? AND path = ?').run(shareId, rel);
}

function startWatch(share) {
  stopWatch(share.id);
  try {
    let timer = null;
    const w = fs.watch(share.path, { recursive: true }, () => {
      clearTimeout(timer);
      timer = setTimeout(() => {
        const fresh = db.prepare('SELECT * FROM shares WHERE id = ?').get(share.id);
        if (fresh) scanShare(fresh).catch(err => console.error('自动扫描失败', err));
      }, 2000);
    });
    w.on('error', err => console.error(`共享「${share.name}」目录监听出错（已忽略）`, err.message));
    watchers.set(share.id, w);
  } catch (e) {
    console.error(`共享「${share.name}」无法监听目录变化（不影响使用，可手动重新扫描）`, e.message);
  }
}
function stopWatch(shareId) {
  const w = watchers.get(shareId);
  if (w) { try { w.close(); } catch { /* ignore */ } watchers.delete(shareId); }
}

// ---------- fileObj ----------
function favoriteSet(userId, shareId) {
  const rows = shareId === undefined
    ? db.prepare('SELECT share_id, path FROM favorites WHERE user_id = ?').all(userId)
    : db.prepare('SELECT share_id, path FROM favorites WHERE user_id = ? AND share_id = ?').all(userId, shareId);
  return new Set(rows.map(r => `${r.share_id}:${r.path}`));
}
function toFileObj(row, shareName, favs) {
  return {
    shareId: row.share_id, shareName, path: row.path, name: row.name,
    size: row.size, mtime: new Date(row.mtime_ms).toISOString(),
    category: row.category, ext: row.ext,
    favorite: favs ? favs.has(`${row.share_id}:${row.path}`) : !!row.favorite,
  };
}
function shareStats(shareId) {
  const r = db.prepare('SELECT COUNT(*) AS c, COALESCE(SUM(size),0) AS s FROM files WHERE share_id = ?').get(shareId);
  return { fileCount: r.c, totalSize: r.s };
}

// ---------- 登录限流 ----------
const loginFails = new Map(); // ip|username -> {count, lockUntil}
function checkLoginLock(key) {
  const rec = loginFails.get(key);
  if (rec && rec.lockUntil > Date.now()) {
    const mins = Math.ceil((rec.lockUntil - Date.now()) / 60000);
    throw new ApiError(429, `尝试次数过多，请 ${mins} 分钟后再试`, 'RATE_LIMITED');
  }
}
function noteLoginFail(key) {
  const rec = loginFails.get(key) || { count: 0, lockUntil: 0 };
  rec.count++;
  if (rec.count >= 5) { rec.lockUntil = Date.now() + 5 * 60000; rec.count = 0; }
  loginFails.set(key, rec);
}

function validateCredentialsInput(body, { needDisplay = false } = {}) {
  const username = typeof body.username === 'string' ? body.username.trim() : '';
  const password = typeof body.password === 'string' ? body.password : '';
  if (!username || username.length > 32 || /\s/.test(username)) throw bad('用户名不正确（1-32 位，不能含空格）');
  if (password.length < 6) throw bad('密码至少 6 位');
  if (password.length > 200) throw bad('密码太长');
  let displayName = typeof body.displayName === 'string' ? body.displayName.trim() : '';
  if (!displayName) displayName = username;
  if (displayName.length > 50) throw bad('显示名称太长');
  return { username, password, displayName };
}

// ---------- 公开 / 鉴权端点 ----------
function handleHealth(req, res) {
  const { c } = db.prepare('SELECT COUNT(*) AS c FROM users').get();
  sendJson(res, 200, {
    ok: true, name: 'FamilyNAS', version: VERSION, setupRequired: c === 0,
    ffmpeg: !!ffmpegPath,
  });
}

async function handleSetup(req, res) {
  const { c } = db.prepare('SELECT COUNT(*) AS c FROM users').get();
  if (c > 0) throw new ApiError(403, '已经初始化过了，请直接登录', 'SETUP_DONE');
  // 首次创建管理员默认只允许在服务器本机完成，防止局域网内其他设备抢先创建。
  // 确需远程初始化时，启动前设置环境变量 NAS_ALLOW_REMOTE_SETUP=1。
  const ip = req.socket.remoteAddress || '';
  const isLoopback = ip === '127.0.0.1' || ip === '::1' || ip === '::ffff:127.0.0.1';
  if (!isLoopback && process.env.NAS_ALLOW_REMOTE_SETUP !== '1') {
    throw new ApiError(403, '首次创建管理员请在服务器电脑本机打开 http://localhost:8787 完成', 'SETUP_LOCAL_ONLY');
  }
  const body = await readJsonBody(req);
  const { username, password, displayName } = validateCredentialsInput(body);
  const info = db.prepare(
    'INSERT INTO users (username, display_name, pass_hash, is_admin, created_at, last_login_at) VALUES (?,?,?,1,?,?)')
    .run(username, displayName, hashPassword(password), nowIso(), nowIso());
  const user = db.prepare('SELECT * FROM users WHERE id = ?').get(info.lastInsertRowid);
  const token = createSession(user, req);
  audit(user, 'setup', `创建管理员 ${username}`, req.socket.remoteAddress);
  sendJson(res, 200, { token, user: publicUser(user) }, { 'Set-Cookie': sessionCookie(token) });
}

async function handleLogin(req, res) {
  const body = await readJsonBody(req);
  const username = typeof body.username === 'string' ? body.username.trim() : '';
  const password = typeof body.password === 'string' ? body.password : '';
  if (!username || !password) throw bad('请输入用户名和密码');
  const ip = req.socket.remoteAddress || '';
  const key = `${ip}|${username.toLowerCase()}`;
  checkLoginLock(key);
  const user = db.prepare('SELECT * FROM users WHERE username = ?').get(username);
  if (!user || !verifyPassword(password, user.pass_hash)) {
    noteLoginFail(key);
    audit(user || { username }, 'login_failed', `登录失败 ${username}`, ip);
    throw new ApiError(401, '用户名或密码不正确', 'INVALID_CREDENTIALS');
  }
  if (user.disabled) throw new ApiError(403, '账号已被禁用，请联系管理员', 'DISABLED');
  loginFails.delete(key);
  db.prepare('UPDATE users SET last_login_at = ? WHERE id = ?').run(nowIso(), user.id);
  const token = createSession(user, req);
  audit(user, 'login', `${username} 登录`, ip);
  sendJson(res, 200, { token, user: publicUser(user) }, { 'Set-Cookie': sessionCookie(token) });
}

function handleLogout(req, res) {
  const user = authenticate(req);
  db.prepare('DELETE FROM sessions WHERE id = ?').run(user.sessionId);
  sendJson(res, 200, { ok: true },
    { 'Set-Cookie': 'nas_session=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0' });
}

function handleMe(req, res) {
  const user = authenticate(req);
  sendJson(res, 200, publicUser(user));
}

// ---------- 文件端点 ----------
function handleShares(req, res) {
  const user = authenticate(req);
  const shares = db.prepare('SELECT * FROM shares ORDER BY id').all();
  const out = [];
  for (const s of shares) {
    const perms = getPerms(user, s.id);
    if (!perms.view) continue;
    out.push({ id: s.id, name: s.name, permissions: perms, ...shareStats(s.id) });
  }
  sendJson(res, 200, out);
}

async function handleBrowse(req, res, url) {
  const user = authenticate(req);
  const share = getShareOr404(url.searchParams.get('shareId'));
  const perms = requirePerm(user, share, 'view');
  const { abs, rel } = resolveInShare(share, url.searchParams.get('path') || '');
  const st = await fsp.stat(abs).catch(() => { throw notFound('目录不存在'); });
  if (!st.isDirectory()) throw bad('这不是一个目录');
  const sort = ['name', 'size', 'mtime'].includes(url.searchParams.get('sort')) ? url.searchParams.get('sort') : 'name';
  const order = url.searchParams.get('order') === 'desc' ? -1 : 1;
  const favs = favoriteSet(user.id, share.id);
  const dirents = await fsp.readdir(abs, { withFileTypes: true });
  const entries = [];
  for (const e of dirents) {
    if (isHiddenName(e.name)) continue;
    const childRel = rel ? `${rel}/${e.name}` : e.name;
    let cst;
    try { cst = await fsp.stat(path.join(abs, e.name)); } catch { continue; }
    const isDir = cst.isDirectory();
    if (!isDir && !cst.isFile()) continue;
    if (e.isSymbolicLink()) {
      // 指向共享外的链接直接不显示
      try {
        const real = await fsp.realpath(path.join(abs, e.name));
        if (!isInside(shareRealRoot(share), real)) continue;
      } catch { continue; }
      if (isDir) continue; // 链接目录不进入
    }
    entries.push({
      name: e.name, path: childRel, isDir,
      size: isDir ? 0 : cst.size,
      mtime: cst.mtime.toISOString(),
      category: isDir ? 'other' : categoryOf(e.name),
      ext: isDir ? '' : extOf(e.name),
      favorite: favs.has(`${share.id}:${childRel}`),
    });
  }
  entries.sort((a, b) => {
    if (a.isDir !== b.isDir) return a.isDir ? -1 : 1; // 目录在前
    let cmp = 0;
    if (sort === 'size') cmp = a.size - b.size;
    else if (sort === 'mtime') cmp = Date.parse(a.mtime) - Date.parse(b.mtime);
    else cmp = a.name.localeCompare(b.name, 'zh-CN', { numeric: true });
    return cmp * order;
  });
  sendJson(res, 200, { share: { id: share.id, name: share.name, permissions: perms }, path: rel, entries });
}

const SORT_SQL = { mtime: 'f.mtime_ms DESC', name: 'f.name ASC', size: 'f.size DESC' };
function pagedFiles(req, res, url, where, params, user) {
  const page = intParam(url.searchParams.get('page'), 1, 1, 100000);
  const pageSize = intParam(url.searchParams.get('pageSize'), 60, 1, 200);
  const sort = SORT_SQL[url.searchParams.get('sort')] ? url.searchParams.get('sort') : 'mtime';
  const total = db.prepare(`SELECT COUNT(*) AS c FROM files f WHERE ${where}`).get(...params).c;
  const rows = db.prepare(
    `SELECT f.*, s.name AS share_name,
       EXISTS(SELECT 1 FROM favorites fv WHERE fv.user_id = ? AND fv.share_id = f.share_id AND fv.path = f.path) AS favorite
     FROM files f JOIN shares s ON s.id = f.share_id
     WHERE ${where} ORDER BY ${SORT_SQL[sort]} LIMIT ? OFFSET ?`)
    .all(user.id, ...params, pageSize, (page - 1) * pageSize);
  sendJson(res, 200, {
    items: rows.map(r => toFileObj(r, r.share_name, null)),
    total, page, pageSize,
  });
}

function handleCategory(req, res, url, cat) {
  const user = authenticate(req);
  const ids = viewableShareIds(user);
  if (!ids.length) {
    return sendJson(res, 200, { items: [], total: 0, page: 1, pageSize: intParam(url.searchParams.get('pageSize'), 60, 1, 200) });
  }
  const inClause = `f.share_id IN (${ids.map(() => '?').join(',')})`;
  if (cat === 'recent') return pagedFiles(req, res, url, inClause, ids, user);
  if (cat === 'favorite') {
    return pagedFiles(req, res, url,
      `${inClause} AND EXISTS(SELECT 1 FROM favorites fv2 WHERE fv2.user_id = ? AND fv2.share_id = f.share_id AND fv2.path = f.path)`,
      [...ids, user.id], user);
  }
  if (!['video', 'image', 'audio', 'document'].includes(cat)) throw notFound('分类不存在');
  return pagedFiles(req, res, url, `${inClause} AND f.category = ?`, [...ids, cat], user);
}

function handleSearch(req, res, url) {
  const user = authenticate(req);
  const ids = viewableShareIds(user);
  if (!ids.length) {
    return sendJson(res, 200, { items: [], total: 0, page: 1, pageSize: intParam(url.searchParams.get('pageSize'), 60, 1, 200) });
  }
  const conds = [`f.share_id IN (${ids.map(() => '?').join(',')})`];
  const params = [...ids];
  const q = (url.searchParams.get('q') || '').trim();
  if (q) {
    const like = `%${q.replace(/[%_\\]/g, '\\$&')}%`;
    conds.push("(f.name LIKE ? ESCAPE '\\' COLLATE NOCASE OR f.path LIKE ? ESCAPE '\\' COLLATE NOCASE)");
    params.push(like, like);
  }
  const type = url.searchParams.get('type');
  if (type && ['video', 'image', 'audio', 'document', 'other'].includes(type)) {
    conds.push('f.category = ?'); params.push(type);
  }
  const minSize = parseFloat(url.searchParams.get('minSize'));
  if (Number.isFinite(minSize)) { conds.push('f.size >= ?'); params.push(minSize); }
  const maxSize = parseFloat(url.searchParams.get('maxSize'));
  if (Number.isFinite(maxSize)) { conds.push('f.size <= ?'); params.push(maxSize); }
  const from = Date.parse(url.searchParams.get('from') || '');
  if (Number.isFinite(from)) { conds.push('f.mtime_ms >= ?'); params.push(from); }
  const to = Date.parse(url.searchParams.get('to') || '');
  if (Number.isFinite(to)) { conds.push('f.mtime_ms <= ?'); params.push(to); }
  return pagedFiles(req, res, url, conds.join(' AND '), params, user);
}

async function statShareFile(share, relParam) {
  const { abs, rel } = resolveInShare(share, relParam || '');
  if (!rel) throw bad('路径不正确');
  const st = await fsp.stat(abs).catch(() => { throw notFound('文件不存在'); });
  if (!st.isFile()) throw bad('这不是一个文件');
  return { abs, rel, st };
}

async function handleMeta(req, res, url) {
  const user = authenticate(req);
  const share = getShareOr404(url.searchParams.get('shareId'));
  const perms = requirePerm(user, share, 'view');
  const { abs, rel, st } = await statShareFile(share, url.searchParams.get('path'));
  const name = rel.split('/').pop();
  const category = categoryOf(name);
  const fav = db.prepare('SELECT 1 FROM favorites WHERE user_id = ? AND share_id = ? AND path = ?')
    .get(user.id, share.id, rel);
  const out = {
    shareId: share.id, shareName: share.name, path: rel, name,
    size: st.size, mtime: st.mtime.toISOString(),
    category, ext: extOf(name), favorite: !!fav, permissions: perms,
    media: null, transcode: null,
  };
  if (category === 'video') {
    out.media = await buildMediaInfo(share, rel, abs, st).catch(() => null);
    out.transcode = transcodeInfo();
  }
  sendJson(res, 200, out);
}

function contentDisposition(name, download) {
  const ascii = name.replace(/[^\x20-\x7e]/g, '_').replace(/"/g, "'");
  return `${download ? 'attachment' : 'inline'}; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(name)}`;
}

async function handleContent(req, res, url) {
  const user = authenticate(req, { allowCookie: true });
  const share = getShareOr404(url.searchParams.get('shareId'));
  const download = url.searchParams.get('download') === '1';
  requirePerm(user, share, 'view');
  if (download) requirePerm(user, share, 'download');
  const { abs, rel, st } = await statShareFile(share, url.searchParams.get('path'));
  const name = rel.split('/').pop();
  const headers = {
    'Content-Type': mimeOf(name),
    'Accept-Ranges': 'bytes',
    'Content-Disposition': contentDisposition(name, download),
    'Cache-Control': 'private, max-age=0',
  };
  let start = 0, end = st.size - 1, status = 200;
  const range = req.headers.range;
  if (range) {
    const m = /^bytes=(\d*)-(\d*)$/.exec(range.trim());
    if (!m || (m[1] === '' && m[2] === '')) {
      res.writeHead(416, { 'Content-Range': `bytes */${st.size}` });
      return res.end();
    }
    if (m[1] === '') { // 后缀范围 bytes=-N
      const suffix = parseInt(m[2], 10);
      if (suffix <= 0) { res.writeHead(416, { 'Content-Range': `bytes */${st.size}` }); return res.end(); }
      start = Math.max(0, st.size - suffix);
    } else {
      start = parseInt(m[1], 10);
      end = m[2] === '' ? st.size - 1 : Math.min(parseInt(m[2], 10), st.size - 1);
    }
    if (start > end || start >= st.size) {
      res.writeHead(416, { 'Content-Range': `bytes */${st.size}` });
      return res.end();
    }
    status = 206;
    headers['Content-Range'] = `bytes ${start}-${end}/${st.size}`;
  }
  headers['Content-Length'] = st.size === 0 ? 0 : end - start + 1;
  res.writeHead(status, headers);
  if (req.method === 'HEAD' || st.size === 0) return res.end();
  const stream = fs.createReadStream(abs, { start, end });
  stream.on('error', () => res.destroy());
  req.on('close', () => stream.destroy());
  stream.pipe(res);
}

// ---------- ffmpeg 发现（转码/缩略图/探测共用） ----------
// 查找顺序：环境变量 FFMPEG_PATH / NAS_FFMPEG_DIR -> 项目 tools/ 目录（发布包自带）
// -> 系统 PATH。
// 找不到时优雅降级：直放播放照常，缩略图走原图兜底，转码端点返回中文提示。
function findTool(envPath, exeName) {
  if (process.env.NAS_DISABLE_FFMPEG === '1') return { path: null, version: null };
  const candidates = [];
  if (envPath) candidates.push(envPath);
  if (process.env.NAS_FFMPEG_DIR) candidates.push(path.join(process.env.NAS_FFMPEG_DIR, exeName));
  candidates.push(path.join(SERVER_ROOT, 'tools', exeName));
  candidates.push(path.join(SERVER_ROOT, 'tools', 'bin', exeName));
  candidates.push(exeName.replace(/\.exe$/i, '')); // PATH
  for (const c of candidates) {
    try {
      const r = spawnSync(c, ['-version'], { timeout: 15000, windowsHide: true, encoding: 'utf8' });
      if (r.status === 0) {
        return { path: c, version: (r.stdout || '').split('\n')[0].trim() || null };
      }
    } catch { /* 继续找下一个 */ }
  }
  return { path: null, version: null };
}
const ffmpegFound = findTool(process.env.FFMPEG_PATH, IS_WIN ? 'ffmpeg.exe' : 'ffmpeg');
const ffprobeFound = findTool(process.env.FFPROBE_PATH, IS_WIN ? 'ffprobe.exe' : 'ffprobe');
let ffmpegPath = ffmpegFound.path;
const ffprobePath = ffprobeFound.path;
const ffmpegVersion = ffmpegFound.version;

// ---------- 设置（settings 表） ----------
function getSetting(key, def) {
  const row = db.prepare('SELECT value FROM settings WHERE key = ?').get(key);
  return row ? row.value : def;
}
function setSetting(key, value) {
  db.prepare('INSERT INTO settings (key, value) VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value = excluded.value')
    .run(key, String(value));
}
function transcodeSettings() {
  return {
    enabled: getSetting('transcode_enabled', '1') === '1',
    hwAccel: getSetting('transcode_hw_accel', '1') === '1',
    defaultQuality: ['1080', '720', '480'].includes(getSetting('transcode_default_quality', '1080'))
      ? getSetting('transcode_default_quality', '1080') : '1080',
    maxCacheMB: Math.min(102400, Math.max(100, parseInt(getSetting('transcode_max_cache_mb', '10240'), 10) || 10240)),
  };
}
// 服务端密钥：签 HLS 播放令牌 / 生成不可猜的转码缓存 ID，首次运行生成后存 DB
let serverSecret = getSetting('server_secret', null);
if (!serverSecret) {
  serverSecret = crypto.randomBytes(32).toString('hex');
  setSetting('server_secret', serverSecret);
}
const hmacHex = (data) => crypto.createHmac('sha256', serverSecret).update(data).digest('hex');

// ---------- 媒体探测（ffprobe，结果缓存进 media_info） ----------
function runCapture(cmd, args, timeoutMs = 20000) {
  return new Promise((resolve) => {
    const p = spawn(cmd, args, { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '', err = '';
    const timer = setTimeout(() => { try { p.kill('SIGKILL'); } catch { /* ignore */ } }, timeoutMs);
    p.stdout.on('data', d => { out += d; if (out.length > 4 * 1024 * 1024) p.kill('SIGKILL'); });
    p.stderr.on('data', d => { err += d; if (err.length > 65536) err = err.slice(-65536); });
    p.on('error', () => { clearTimeout(timer); resolve({ code: -1, out, err }); });
    p.on('close', (code) => { clearTimeout(timer); resolve({ code, out, err }); });
  });
}

async function probeRaw(share, rel, abs, st) {
  if (!ffprobePath) return null;
  const mtimeMs = Math.round(st.mtimeMs);
  const cached = db.prepare('SELECT * FROM media_info WHERE share_id = ? AND path = ?').get(share.id, rel);
  if (cached && cached.size === st.size && cached.mtime_ms === mtimeMs) {
    try { return JSON.parse(cached.probe_json); } catch { /* 重新探测 */ }
  }
  const r = await runCapture(ffprobePath,
    ['-v', 'error', '-print_format', 'json', '-show_format', '-show_streams', abs]);
  if (r.code !== 0) return null;
  let probe;
  try { probe = JSON.parse(r.out); } catch { return null; }
  if (!probe || !Array.isArray(probe.streams)) return null;
  db.prepare(`INSERT INTO media_info (share_id, path, size, mtime_ms, probe_json, probed_at) VALUES (?,?,?,?,?,?)
              ON CONFLICT(share_id, path) DO UPDATE SET size=excluded.size, mtime_ms=excluded.mtime_ms,
                probe_json=excluded.probe_json, probed_at=excluded.probed_at`)
    .run(share.id, rel, st.size, mtimeMs, JSON.stringify(probe), nowIso());
  return probe;
}

const TEXT_SUB_CODECS = new Set(['subrip', 'ass', 'ssa', 'webvtt', 'mov_text', 'text']);
const LANG_LABELS = {
  zh: '中文', chi: '中文', chs: '中文', zho: '中文', cn: '中文', 'zh-cn': '中文', 'zh-tw': '繁体中文',
  en: 'English', eng: 'English', ja: '日本語', jpn: '日本語', ko: '한국어', kor: '한국어',
};
function langLabel(lang, fallback) {
  if (!lang) return fallback;
  return LANG_LABELS[String(lang).toLowerCase()] || lang;
}

// 外挂字幕：与视频同目录、同主名（可带语言后缀，如 电影.zh.srt / 电影.eng.ass）
async function listExternalSubtitles(share, rel) {
  const name = rel.split('/').pop();
  const base = name.slice(0, name.length - path.extname(name).length);
  const parentRel = rel.split('/').slice(0, -1).join('/');
  let dirAbs;
  try { dirAbs = resolveInShare(share, parentRel).abs; } catch { return []; }
  let entries;
  try { entries = await fsp.readdir(dirAbs); } catch { return []; }
  const found = [];
  for (const entry of entries) {
    const ext = extOf(entry);
    if (!['srt', 'ass', 'ssa', 'vtt'].includes(ext)) continue;
    const stem = entry.slice(0, entry.length - path.extname(entry).length);
    const lowerStem = stem.toLowerCase(), lowerBase = base.toLowerCase();
    if (lowerStem !== lowerBase && !lowerStem.startsWith(lowerBase + '.')) continue;
    const langPart = lowerStem === lowerBase ? '' : stem.slice(base.length + 1);
    found.push({ fileName: entry, abs: path.join(dirAbs, entry), ext, lang: langPart || null });
  }
  found.sort((a, b) => a.fileName.localeCompare(b.fileName, 'zh-CN'));
  return found.map((f, i) => ({
    id: `ext:${i}`,
    label: f.lang ? `外挂字幕 · ${langLabel(f.lang, f.lang)}` : '外挂字幕',
    lang: f.lang, source: 'external', fileName: f.fileName, abs: f.abs, ext: f.ext,
  }));
}

function embeddedSubtitles(probe) {
  if (!probe) return [];
  const out = [];
  for (const s of probe.streams) {
    if (s.codec_type !== 'subtitle') continue;
    const isText = TEXT_SUB_CODECS.has(s.codec_name);
    const title = s.tags?.title;
    const lang = s.tags?.language;
    out.push({
      id: `emb:${s.index}`,
      label: title || (lang ? `内嵌字幕 · ${langLabel(lang, lang)}` : '内嵌字幕'),
      lang: lang || null, source: 'embedded', streamIndex: s.index, codec: s.codec_name, isText,
    });
  }
  return out;
}

// 直放判定：容器+视频编码+音频编码都受客户端支持才直放
function assessDirectPlay(ext, probe) {
  if (!probe) {
    const ok = ['mp4', 'm4v', 'webm'].includes(ext);
    return {
      web: ok, android: ok,
      reason: ok ? '' : '该格式浏览器可能无法直接播放',
    };
  }
  const v = probe.streams.find(s => s.codec_type === 'video');
  const a = probe.streams.find(s => s.codec_type === 'audio');
  const vcodec = v?.codec_name || '';
  const acodec = a?.codec_name || '';
  const webOk = ['mp4', 'm4v', 'webm'].includes(ext)
    && ['h264', 'vp9', 'av1'].includes(vcodec)
    && (!acodec || ['aac', 'mp3', 'opus', 'vorbis'].includes(acodec));
  const androidOk = ['mp4', 'm4v', 'mkv', 'webm', 'mov', 'ts'].includes(ext)
    && ['h264', 'hevc', 'vp9', 'av1', 'mpeg4'].includes(vcodec)
    && (!acodec || ['aac', 'mp3', 'opus', 'vorbis', 'flac'].includes(acodec));
  let reason = '';
  if (!webOk || !androidOk) {
    const parts = [];
    if (!['mp4', 'm4v', 'webm', 'mkv', 'mov', 'ts'].includes(ext)) parts.push(`容器 ${ext.toUpperCase()} 不受支持`);
    else if (vcodec && !['h264', 'hevc', 'vp9', 'av1', 'mpeg4'].includes(vcodec)) parts.push(`视频编码 ${vcodec} 不受支持`);
    else if (acodec && !['aac', 'mp3', 'opus', 'vorbis', 'flac'].includes(acodec)) parts.push(`音频编码 ${acodec} 不受支持`);
    else if (ext === 'mkv' || vcodec === 'hevc') parts.push('MKV/HEVC 浏览器无法直接播放');
    reason = parts.join('；');
  }
  return { web: webOk, android: androidOk, reason };
}

async function buildMediaInfo(share, rel, abs, st) {
  const ext = extOf(rel.split('/').pop());
  const probe = await probeRaw(share, rel, abs, st);
  const external = await listExternalSubtitles(share, rel);
  const embedded = embeddedSubtitles(probe).filter(s => s.isText);
  const subtitles = [...external, ...embedded]
    .map(({ id, label, lang, source }) => ({ id, label, lang, source }));
  if (!probe) {
    return {
      container: ext, videoCodec: null, width: null, height: null, durationSec: null,
      audioCodecs: [], directPlay: assessDirectPlay(ext, null), subtitles,
    };
  }
  const v = probe.streams.find(s => s.codec_type === 'video');
  const duration = parseFloat(probe.format?.duration || v?.duration || '');
  return {
    container: ext,
    videoCodec: v?.codec_name || null,
    width: v?.width || null,
    height: v?.height || null,
    durationSec: Number.isFinite(duration) ? Math.round(duration * 10) / 10 : null,
    audioCodecs: probe.streams.filter(s => s.codec_type === 'audio').map(s => s.codec_name),
    directPlay: assessDirectPlay(ext, probe),
    subtitles,
  };
}
function transcodeInfo() {
  const s = transcodeSettings();
  return {
    available: !!ffmpegPath, enabled: s.enabled, hwAccel: s.hwAccel,
    defaultQuality: s.defaultQuality, qualities: ['1080', '720', '480'],
  };
}
function runFfmpeg(args) {
  return new Promise((resolve) => {
    const p = spawn(ffmpegPath, args, { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    const timer = setTimeout(() => { try { p.kill('SIGKILL'); } catch { /* ignore */ } }, 30000);
    p.on('error', () => { clearTimeout(timer); resolve(false); });
    p.on('close', (code) => { clearTimeout(timer); resolve(code === 0); });
  });
}
async function handleThumb(req, res, url) {
  const user = authenticate(req, { allowCookie: true });
  const share = getShareOr404(url.searchParams.get('shareId'));
  requirePerm(user, share, 'view');
  const { abs, rel, st } = await statShareFile(share, url.searchParams.get('path'));
  const name = rel.split('/').pop();
  const cat = categoryOf(name);
  if (cat !== 'image' && cat !== 'video') throw notFound('该文件没有缩略图');
  const w = intParam(url.searchParams.get('w'), 320, 64, 640);
  const cacheKey = crypto.createHash('sha256')
    .update(`${share.id}|${rel}|${Math.round(st.mtimeMs)}|${st.size}|${w}`).digest('hex');
  const cacheFile = path.join(THUMB_DIR, `${cacheKey}.jpg`);
  const sendThumb = async () => {
    const data = await fsp.readFile(cacheFile);
    res.writeHead(200, {
      'Content-Type': 'image/jpeg', 'Content-Length': data.length,
      'Cache-Control': 'private, max-age=86400',
    });
    res.end(data);
  };
  try { await fsp.access(cacheFile); return await sendThumb(); } catch { /* 生成 */ }

  let ok = false;
  if (ffmpegPath) {
    const tmp = `${cacheFile}.${crypto.randomBytes(4).toString('hex')}.tmp.jpg`;
    const scale = `scale='min(${w},iw)':-2`;
    if (cat === 'image') {
      ok = await runFfmpeg(['-v', 'error', '-i', abs, '-vf', scale, '-frames:v', '1', '-q:v', '4', '-y', tmp]);
    } else {
      // 先试第 1 秒，短视频失败再试第 0 秒
      ok = await runFfmpeg(['-v', 'error', '-ss', '1', '-i', abs, '-vf', scale, '-frames:v', '1', '-q:v', '4', '-y', tmp]);
      if (!ok) ok = await runFfmpeg(['-v', 'error', '-ss', '0', '-i', abs, '-vf', scale, '-frames:v', '1', '-q:v', '4', '-y', tmp]);
    }
    if (ok) {
      try { await fsp.rename(tmp, cacheFile); } catch { ok = false; }
    }
    if (!ok) await fsp.unlink(tmp).catch(() => {});
  }
  if (ok) return sendThumb();
  if (cat === 'image') {
    // 无 ffmpeg / 生成失败：原图兜底
    res.writeHead(200, {
      'Content-Type': mimeOf(name), 'Content-Length': st.size,
      'Cache-Control': 'private, max-age=3600',
    });
    const stream = fs.createReadStream(abs);
    stream.on('error', () => res.destroy());
    req.on('close', () => stream.destroy());
    return stream.pipe(res);
  }
  throw notFound('无法生成缩略图');
}

// ---------- 转码引擎（HLS，QSV 硬件编码优先，失败自动回退 libx264） ----------
const QUALITY_PRESETS = {
  '1080': { maxHeight: 1080, videoKbps: 6000 },
  '720': { maxHeight: 720, videoKbps: 2800 },
  '480': { maxHeight: 480, videoKbps: 1200 },
};
const MAX_TRANSCODE_CONCURRENT = Math.min(4, Math.max(1,
  parseInt(process.env.NAS_TRANSCODE_CONCURRENT || '1', 10) || 1));
const transcodeJobs = new Map(); // jobId -> job
const transcodeQueue = [];
let transcodeRunning = 0;
let qsvBroken = false; // 本次运行内 QSV 初始化失败过就不再重试

function transcodeJobId(share, rel, st, quality) {
  // HMAC 派生：源文件变化（size/mtime）自动换新 ID，旧缓存靠容量淘汰；ID 不可猜
  return hmacHex(`${share.id}|${rel}|${st.size}|${Math.round(st.mtimeMs)}|${quality}`).slice(0, 40);
}
function jobDir(jobId) { return path.join(TRANSCODE_DIR, jobId); }

async function dirSizeBytes(dir) {
  let total = 0;
  let entries;
  try { entries = await fsp.readdir(dir, { withFileTypes: true }); } catch { return 0; }
  for (const e of entries) {
    const p = path.join(dir, e.name);
    try {
      if (e.isDirectory()) total += await dirSizeBytes(p);
      else total += (await fsp.stat(p)).size;
    } catch { /* ignore */ }
  }
  return total;
}

async function playlistReady(dir) {
  try {
    const text = await fsp.readFile(path.join(dir, 'index.m3u8'), 'utf8');
    return text.includes('.ts');
  } catch { return false; }
}
async function playlistComplete(dir) {
  try {
    const text = await fsp.readFile(path.join(dir, 'index.m3u8'), 'utf8');
    return text.includes('#EXT-X-ENDLIST');
  } catch { return false; }
}

// 从磁盘缓存恢复一个已完成任务（服务重启后仍可直接播）
async function loadCachedJob(jobId) {
  const dir = jobDir(jobId);
  try {
    const meta = JSON.parse(await fsp.readFile(path.join(dir, 'meta.json'), 'utf8'));
    if (!(await playlistComplete(dir))) return null;
    const job = {
      jobId, shareId: meta.shareId, path: meta.path, name: meta.name, quality: meta.quality,
      status: 'done', progress: 100, encoder: meta.encoder || null, cached: true,
      error: null, startedAt: meta.startedAt || null, finishedAt: meta.finishedAt || null,
      startedBy: meta.startedBy ?? null, dir,
    };
    transcodeJobs.set(jobId, job);
    return job;
  } catch { return null; }
}
async function loadTranscodeCache() {
  let entries = [];
  try { entries = await fsp.readdir(TRANSCODE_DIR); } catch { return; }
  for (const entry of entries) {
    if (/^[a-f0-9]{40}$/.test(entry)) await loadCachedJob(entry);
  }
}

function makeHlsToken(userId, jobId) {
  // 有效期对齐到整点窗口：同一小时内令牌稳定，客户端轮询不会拿到新 URL 反复重挂播放器
  const exp = (Math.floor(Date.now() / 3600000) + 6) * 3600;
  const payload = `${userId}.${exp}`;
  return `${Buffer.from(payload).toString('base64url')}.${hmacHex(`hls|${jobId}|${payload}`).slice(0, 32)}`;
}
function verifyHlsToken(token, jobId) {
  try {
    const [b64, sig] = String(token || '').split('.');
    if (!b64 || !sig) return null;
    const payload = Buffer.from(b64, 'base64url').toString('utf8');
    const expected = hmacHex(`hls|${jobId}|${payload}`).slice(0, 32);
    if (sig.length !== expected.length
      || !crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expected))) return null;
    const [userId, exp] = payload.split('.');
    if (!userId || parseInt(exp, 10) < Math.floor(Date.now() / 1000)) return null;
    return parseInt(userId, 10);
  } catch { return null; }
}

async function jobPublic(job, user, cachedOverride) {
  const ready = job.status === 'done' || (job.status === 'running' && await playlistReady(job.dir));
  return {
    jobId: job.jobId, status: job.status, quality: job.quality,
    encoder: job.encoder || null, cached: cachedOverride !== undefined ? cachedOverride : !!job.cached,
    progress: job.progress ?? null,
    playlistUrl: ready ? `/api/hls/${job.jobId}/index.m3u8?t=${makeHlsToken(user.id, job.jobId)}` : null,
    error: job.error || null,
  };
}

function targetDimensions(probe, maxHeight) {
  const v = probe?.streams?.find(s => s.codec_type === 'video');
  let w = v?.width || 1280, h = v?.height || 720;
  // 旋转元数据：90/270 度时宽高互换
  const rotation = Math.abs(parseInt(v?.tags?.rotate || '0', 10)) % 180;
  const sideRotation = (v?.side_data_list || []).some(sd => Math.abs(sd.rotation || 0) % 180 === 90);
  if (rotation === 90 || sideRotation) [w, h] = [h, w];
  if (h > maxHeight) { w = Math.round(w * maxHeight / h); h = maxHeight; }
  w = Math.max(2, w - (w % 2));
  h = Math.max(2, h - (h % 2));
  return { w, h };
}

function buildTranscodeArgs(encoder, abs, dir, dims, preset, hasAudio) {
  const isQsv = encoder === 'h264_qsv';
  const args = ['-hide_banner', '-nostats', '-progress', 'pipe:1'];
  if (isQsv) args.push('-init_hw_device', 'qsv=hw', '-filter_hw_device', 'hw');
  args.push('-i', abs, '-map', '0:v:0');
  if (hasAudio) args.push('-map', '0:a:0'); else args.push('-an');
  args.push('-vf', isQsv
    ? `scale=${dims.w}:${dims.h},format=nv12,hwupload`
    : `scale=${dims.w}:${dims.h},format=yuv420p`);
  args.push('-c:v', encoder);
  if (!isQsv) args.push('-preset', 'veryfast');
  args.push('-b:v', `${preset.videoKbps}k`, '-maxrate', `${preset.videoKbps}k`,
    '-bufsize', `${preset.videoKbps * 2}k`,
    '-g', '96', '-keyint_min', '96', '-sc_threshold', '0');
  if (hasAudio) args.push('-c:a', 'aac', '-b:a', '160k', '-ac', '2');
  args.push('-f', 'hls', '-hls_time', '4', '-hls_playlist_type', 'event',
    '-hls_flags', 'independent_segments',
    '-hls_segment_filename', path.join(dir, 'seg_%05d.ts'),
    path.join(dir, 'index.m3u8'));
  return args;
}

function runTranscodeAttempt(job, encoder, args, durationSec) {
  return new Promise((resolve) => {
    const proc = spawn(ffmpegPath, args, { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    job.proc = proc;
    let stderrTail = '';
    let stdoutBuf = '';
    const timeoutMs = Math.min(6 * 3600 * 1000,
      Math.max(15 * 60 * 1000, (durationSec || 600) * 3 * 1000));
    const timer = setTimeout(() => {
      job.timedOut = true;
      try { proc.kill('SIGKILL'); } catch { /* ignore */ }
    }, timeoutMs);
    proc.stdout.on('data', (d) => {
      stdoutBuf += d.toString();
      const lines = stdoutBuf.split('\n');
      stdoutBuf = lines.pop() || '';
      for (const line of lines) {
        const m = /^out_time_ms=(\d+)/.exec(line.trim());
        if (m && durationSec > 0) {
          // ffmpeg 的 out_time_ms 实际单位是微秒
          const sec = parseInt(m[1], 10) / 1e6;
          job.progress = Math.min(99, Math.floor(sec / durationSec * 100));
        }
      }
    });
    proc.stderr.on('data', (d) => {
      stderrTail = (stderrTail + d.toString()).slice(-4096);
    });
    proc.on('error', () => { clearTimeout(timer); resolve({ ok: false, stderrTail }); });
    proc.on('close', (code) => {
      clearTimeout(timer);
      job.proc = null;
      resolve({ ok: code === 0, code, stderrTail });
    });
  });
}

async function wipeJobDir(dir) {
  try {
    for (const entry of await fsp.readdir(dir)) {
      await fsp.rm(path.join(dir, entry), { recursive: true, force: true });
    }
  } catch { /* ignore */ }
}

async function enforceCacheCap() {
  const capBytes = transcodeSettings().maxCacheMB * 1024 * 1024;
  const done = [...transcodeJobs.values()]
    .filter(j => j.status === 'done')
    .sort((a, b) => String(a.finishedAt || '').localeCompare(String(b.finishedAt || '')));
  let total = 0;
  const sizes = new Map();
  for (const j of done) { const s = await dirSizeBytes(j.dir); sizes.set(j.jobId, s); total += s; }
  for (const j of done) {
    if (total <= capBytes) break;
    await fsp.rm(j.dir, { recursive: true, force: true }).catch(() => {});
    transcodeJobs.delete(j.jobId);
    total -= sizes.get(j.jobId) || 0;
  }
}

async function runTranscodeJob(job) {
  job.status = 'running';
  job.startedAt = nowIso();
  job.progress = 0;
  try {
    const share = db.prepare('SELECT * FROM shares WHERE id = ?').get(job.shareId);
    if (!share) throw new Error('共享已被移除');
    const { abs, st } = await statShareFile(share, job.path);
    const probe = await probeRaw(share, job.path, abs, st);
    const preset = QUALITY_PRESETS[job.quality];
    const dims = targetDimensions(probe, preset.maxHeight);
    const hasAudio = !!probe?.streams?.some(s => s.codec_type === 'audio');
    const durationSec = parseFloat(probe?.format?.duration || '') || null;
    await fsp.mkdir(job.dir, { recursive: true });
    await wipeJobDir(job.dir);
    const settings = transcodeSettings();
    const encoders = (settings.hwAccel && !qsvBroken) ? ['h264_qsv', 'libx264'] : ['libx264'];
    let lastErr = '';
    for (const encoder of encoders) {
      if (job.cancelled) break;
      job.encoder = encoder;
      job.progress = 0;
      const args = buildTranscodeArgs(encoder, abs, job.dir, dims, preset, hasAudio);
      const result = await runTranscodeAttempt(job, encoder, args, durationSec);
      if (job.cancelled) break;
      if (result.ok && await playlistComplete(job.dir)) {
        job.status = 'done';
        job.progress = 100;
        job.finishedAt = nowIso();
        job.cached = false;
        await fsp.writeFile(path.join(job.dir, 'meta.json'), JSON.stringify({
          shareId: job.shareId, path: job.path, name: job.name, quality: job.quality,
          encoder, startedAt: job.startedAt, finishedAt: job.finishedAt, startedBy: job.startedBy,
        }));
        audit({ id: job.startedBy, username: job.startedByName }, 'transcode_done',
          `转码完成 ${job.name} ${job.quality}p（${encoder === 'h264_qsv' ? '硬件加速' : '软件编码'}）`, null);
        await enforceCacheCap();
        return;
      }
      lastErr = result.stderrTail || '';
      if (encoder === 'h264_qsv') {
        qsvBroken = true;
        console.error('QSV 硬件编码失败，本次运行改用软件编码。ffmpeg 输出尾部：', lastErr.slice(-500));
        await wipeJobDir(job.dir);
      }
    }
    if (job.cancelled) {
      job.status = 'cancelled';
      job.error = '已取消';
      await wipeJobDir(job.dir);
      return;
    }
    job.status = 'error';
    job.error = job.timedOut ? '转码超时，已停止' : '转码失败，该视频可能已损坏或格式特殊';
    console.error(`转码失败 ${job.name}：`, lastErr.slice(-1000));
    await wipeJobDir(job.dir);
  } catch (e) {
    job.status = job.cancelled ? 'cancelled' : 'error';
    job.error = job.cancelled ? '已取消' : '转码失败，请稍后再试';
    console.error('转码任务出错', e);
  } finally {
    job.finishedAt = job.finishedAt || nowIso();
    job.proc = null;
  }
}

function pumpTranscodeQueue() {
  while (transcodeRunning < MAX_TRANSCODE_CONCURRENT && transcodeQueue.length) {
    const job = transcodeQueue.shift();
    if (job.status !== 'queued') continue;
    transcodeRunning++;
    runTranscodeJob(job)
      .catch(err => console.error('转码队列出错', err))
      .finally(() => { transcodeRunning--; pumpTranscodeQueue(); });
  }
}

async function handleTranscodeStart(req, res) {
  const user = authenticate(req);
  const body = await readJsonBody(req);
  const share = getShareOr404(body.shareId);
  requirePerm(user, share, 'view');
  const quality = String(body.quality || '');
  if (!QUALITY_PRESETS[quality]) throw bad('清晰度不正确');
  const settings = transcodeSettings();
  if (!settings.enabled) throw forbidden('转码功能已被管理员关闭，可尝试原画播放');
  if (!ffmpegPath) {
    throw new ApiError(503, '服务器未安装 ffmpeg，无法转码，可尝试原画播放', 'FFMPEG_MISSING');
  }
  const { rel, st } = await statShareFile(share, body.path);
  const name = rel.split('/').pop();
  if (categoryOf(name) !== 'video') throw bad('只有视频可以转码');
  const jobId = transcodeJobId(share, rel, st, quality);
  let job = transcodeJobs.get(jobId);
  if (job && job.status === 'error') { transcodeJobs.delete(jobId); job = null; }
  if (!job) job = await loadCachedJob(jobId);
  const hitCache = !!job && job.status === 'done';
  if (!job) {
    job = {
      jobId, shareId: share.id, path: rel, name, quality,
      status: 'queued', progress: null, encoder: null, cached: false, error: null,
      startedAt: null, finishedAt: null, startedBy: user.id, startedByName: user.username,
      dir: jobDir(jobId), cancelled: false, proc: null,
    };
    transcodeJobs.set(jobId, job);
    transcodeQueue.push(job);
    audit(user, 'transcode_start', `请求转码 ${share.name}/${rel} ${quality}p`, req.socket.remoteAddress);
    pumpTranscodeQueue();
  }
  sendJson(res, 200, await jobPublic(job, user, hitCache));
}

async function getJobForUser(user, jobId) {
  if (!/^[a-f0-9]{40}$/.test(String(jobId || ''))) throw bad('任务参数不正确');
  let job = transcodeJobs.get(jobId);
  if (!job) job = await loadCachedJob(jobId);
  if (!job) throw notFound('转码任务不存在或缓存已被清理');
  const share = getShareOr404(job.shareId);
  requirePerm(user, share, 'view');
  return job;
}

async function handleTranscodeStatus(req, res, url) {
  const user = authenticate(req);
  const job = await getJobForUser(user, url.searchParams.get('jobId'));
  sendJson(res, 200, await jobPublic(job, user));
}

async function cancelTranscodeJob(job) {
  if (job.status === 'queued') {
    job.cancelled = true;
    job.status = 'cancelled';
    job.error = '已取消';
    job.finishedAt = nowIso();
  } else if (job.status === 'running') {
    job.cancelled = true;
    if (job.proc) { try { job.proc.kill('SIGKILL'); } catch { /* ignore */ } }
  }
}
async function handleTranscodeCancel(req, res) {
  const user = authenticate(req);
  const body = await readJsonBody(req);
  const job = await getJobForUser(user, body.jobId);
  if (!user.is_admin && job.startedBy !== user.id) throw forbidden('只能取消自己发起的转码');
  await cancelTranscodeJob(job);
  sendJson(res, 200, { ok: true });
}

// HLS 播放列表与分片：Bearer / cookie / 签名令牌（?t=）任一即可，最终都校验共享权限
async function authenticateHls(req, url, jobId) {
  const tokenUserId = verifyHlsToken(url.searchParams.get('t'), jobId);
  if (tokenUserId) {
    const user = db.prepare('SELECT * FROM users WHERE id = ?').get(tokenUserId);
    if (user && !user.disabled) return user;
    throw unauthorized('播放链接已失效，请刷新页面重试');
  }
  return authenticate(req, { allowCookie: true });
}
async function handleHls(req, res, url, jobId, fileName) {
  const user = await authenticateHls(req, url, jobId);
  const job = await getJobForUser(user, jobId);
  if (fileName === 'index.m3u8') {
    const playlistPath = path.join(job.dir, 'index.m3u8');
    const text = await fsp.readFile(playlistPath, 'utf8').catch(() => null);
    if (!text) throw notFound('转码尚未开始，请稍后再试');
    const token = makeHlsToken(user.id, jobId);
    const rewritten = text.split('\n').map(line => {
      const trimmed = line.trim();
      return /^seg_\d+\.ts$/.test(trimmed) ? `${trimmed}?t=${token}` : line;
    }).join('\n');
    res.writeHead(200, {
      'Content-Type': 'application/vnd.apple.mpegurl',
      'Content-Length': Buffer.byteLength(rewritten),
      'Cache-Control': 'private, no-cache',
    });
    return res.end(rewritten);
  }
  if (!/^seg_\d{5}\.ts$/.test(fileName)) throw notFound('不存在');
  const segPath = path.join(job.dir, fileName);
  const st = await fsp.stat(segPath).catch(() => null);
  if (!st || !st.isFile()) throw notFound('分片不存在');
  res.writeHead(200, {
    'Content-Type': 'video/mp2t',
    'Content-Length': st.size,
    'Cache-Control': 'private, max-age=3600',
  });
  if (req.method === 'HEAD') return res.end();
  const stream = fs.createReadStream(segPath);
  stream.on('error', () => res.destroy());
  req.on('close', () => stream.destroy());
  stream.pipe(res);
}

// ---------- 字幕（外挂/内嵌 -> WebVTT） ----------
async function handleSubtitle(req, res, url) {
  const user = authenticate(req, { allowCookie: true });
  const share = getShareOr404(url.searchParams.get('shareId'));
  requirePerm(user, share, 'view');
  const { abs, rel, st } = await statShareFile(share, url.searchParams.get('path'));
  const subId = String(url.searchParams.get('sub') || '');
  const cacheKey = hmacHex(`sub|${share.id}|${rel}|${st.size}|${Math.round(st.mtimeMs)}|${subId}`).slice(0, 40);
  const cacheFile = path.join(SUBTITLE_DIR, `${cacheKey}.vtt`);
  const sendVtt = async (file) => {
    const data = await fsp.readFile(file);
    res.writeHead(200, {
      'Content-Type': 'text/vtt; charset=utf-8', 'Content-Length': data.length,
      'Cache-Control': 'private, max-age=86400',
    });
    res.end(data);
  };
  try { await fsp.access(cacheFile); return await sendVtt(cacheFile); } catch { /* 生成 */ }

  let ffmpegArgs = null;
  if (subId.startsWith('ext:')) {
    const external = await listExternalSubtitles(share, rel);
    const sub = external.find(s => s.id === subId);
    if (!sub) throw notFound('字幕不存在');
    // 外挂字幕文件同样做真实路径包含校验
    const real = await fsp.realpath(sub.abs).catch(() => null);
    if (!real || !isInside(shareRealRoot(share), real)) throw forbidden('路径超出共享范围');
    if (sub.ext === 'vtt') return sendVtt(real);
    ffmpegArgs = ['-v', 'error', '-i', real, '-f', 'webvtt'];
  } else if (subId.startsWith('emb:')) {
    const probe = await probeRaw(share, rel, abs, st);
    const sub = embeddedSubtitles(probe).find(s => s.id === subId);
    if (!sub) throw notFound('字幕不存在');
    if (!sub.isText) throw bad('该字幕是图片字幕，暂不支持在线显示');
    ffmpegArgs = ['-v', 'error', '-i', abs, '-map', `0:${sub.streamIndex}`, '-f', 'webvtt'];
  } else {
    throw bad('字幕参数不正确');
  }
  if (!ffmpegPath) throw new ApiError(503, '服务器未安装 ffmpeg，无法转换字幕', 'FFMPEG_MISSING');
  const tmp = `${cacheFile}.${crypto.randomBytes(4).toString('hex')}.tmp.vtt`;
  const ok = await runFfmpeg([...ffmpegArgs, '-y', tmp]);
  if (!ok) {
    await fsp.unlink(tmp).catch(() => {});
    throw new ApiError(500, '字幕转换失败', 'SUBTITLE_FAILED');
  }
  try { await fsp.rename(tmp, cacheFile); } catch { await fsp.unlink(tmp).catch(() => {}); }
  return sendVtt(cacheFile);
}

// 文件删除/共享移除时清理对应转码缓存（尽力而为，不阻塞主流程）
function cleanupTranscodeFor(shareId, relPath) {
  (async () => {
    for (const job of [...transcodeJobs.values()]) {
      if (job.shareId !== shareId) continue;
      if (relPath && job.path !== relPath) continue;
      if (job.status === 'running' || job.status === 'queued') await cancelTranscodeJob(job);
      transcodeJobs.delete(job.jobId);
      await fsp.rm(job.dir, { recursive: true, force: true }).catch(() => {});
    }
  })().catch(err => console.error('清理转码缓存失败', err));
}

// ---------- 上传 / 删除 / 回收站 / 收藏 ----------
async function handleUpload(req, res, url) {
  const user = authenticate(req);
  const share = getShareOr404(url.searchParams.get('shareId'));
  requirePerm(user, share, 'upload');
  const dirRel = validateRelPath(url.searchParams.get('path') || '');
  const { abs: dirAbs } = resolveInShare(share, dirRel);
  const dirStat = await fsp.stat(dirAbs).catch(() => { throw notFound('目标目录不存在'); });
  if (!dirStat.isDirectory()) throw bad('目标不是目录');
  const name = sanitizeFilename(url.searchParams.get('name') || '');
  const declared = parseInt(req.headers['content-length'] || '', 10);
  if (Number.isFinite(declared) && declared > MAX_UPLOAD) {
    throw new ApiError(413, `文件太大，上限 ${Math.round(MAX_UPLOAD / 1024 / 1024)} MB`, 'TOO_LARGE');
  }
  const tmpName = `.upload-${crypto.randomBytes(8).toString('hex')}.tmp`;
  const tmpAbs = path.join(dirAbs, tmpName);
  let received = 0;
  try {
    await new Promise((resolve, reject) => {
      const out = fs.createWriteStream(tmpAbs);
      let failed = false;
      const fail = (e) => { if (!failed) { failed = true; out.destroy(); reject(e); } };
      req.on('data', (chunk) => {
        received += chunk.length;
        if (received > MAX_UPLOAD) {
          fail(new ApiError(413, `文件太大，上限 ${Math.round(MAX_UPLOAD / 1024 / 1024)} MB`, 'TOO_LARGE'));
          req.destroy();
        }
      });
      req.on('error', fail);
      out.on('error', fail);
      out.on('finish', resolve);
      req.pipe(out);
    });
  } catch (e) {
    await fsp.unlink(tmpAbs).catch(() => {});
    throw e;
  }
  const finalName = await uniquePath(dirAbs, name); // 不覆盖，重名自动加后缀
  const finalAbs = path.join(dirAbs, finalName);
  await fsp.rename(tmpAbs, finalAbs);
  const rel = dirRel ? `${dirRel}/${finalName}` : finalName;
  const st = await fsp.stat(finalAbs);
  indexOneFile(share, rel, st);
  audit(user, 'upload', `上传 ${share.name}/${rel}（${st.size} 字节）`, req.socket.remoteAddress);
  sendJson(res, 200, toFileObj(
    { share_id: share.id, path: rel, name: finalName, size: st.size, mtime_ms: Math.round(st.mtimeMs), category: categoryOf(finalName), ext: extOf(finalName) },
    share.name, favoriteSet(user.id, share.id)));
}

async function moveFile(src, dst) {
  try { await fsp.rename(src, dst); }
  catch (e) {
    if (e.code !== 'EXDEV') throw e;
    await fsp.copyFile(src, dst); // 跨盘：复制后删除
    await fsp.unlink(src);
  }
}

async function handleDelete(req, res) {
  const user = authenticate(req);
  const body = await readJsonBody(req);
  const share = getShareOr404(body.shareId);
  requirePerm(user, share, 'delete');
  const { abs, rel, st } = await statShareFile(share, body.path);
  const name = rel.split('/').pop();
  const trashId = crypto.randomBytes(12).toString('hex');
  const trashSubDir = path.join(TRASH_DIR, trashId);
  await fsp.mkdir(trashSubDir, { recursive: true });
  const storedRel = `${trashId}/${name}`;
  await moveFile(abs, path.join(TRASH_DIR, storedRel));
  db.prepare(`INSERT INTO trash (id, share_id, share_name, original_path, name, size, stored_rel, deleted_at, deleted_by, deleted_by_name)
              VALUES (?,?,?,?,?,?,?,?,?,?)`)
    .run(trashId, share.id, share.name, rel, name, st.size, storedRel, nowIso(), user.id, user.username);
  unindexFile(share.id, rel);
  cleanupTranscodeFor(share.id, rel);
  audit(user, 'delete', `删除 ${share.name}/${rel}（移入回收站）`, req.socket.remoteAddress);
  sendJson(res, 200, { ok: true, trashId });
}

function handleTrashList(req, res) {
  const user = authenticate(req);
  const rows = user.is_admin
    ? db.prepare('SELECT * FROM trash ORDER BY deleted_at DESC').all()
    : db.prepare('SELECT * FROM trash WHERE deleted_by = ? ORDER BY deleted_at DESC').all(user.id);
  sendJson(res, 200, rows.map(r => ({
    id: r.id, shareId: r.share_id, shareName: r.share_name, originalPath: r.original_path,
    name: r.name, size: r.size, deletedAt: r.deleted_at,
    deletedBy: r.deleted_by_name, deletedById: r.deleted_by,
  })));
}

async function handleTrashRestore(req, res) {
  const user = authenticate(req);
  const body = await readJsonBody(req);
  const item = db.prepare('SELECT * FROM trash WHERE id = ?').get(String(body.id || ''));
  if (!item) throw notFound('回收站里没有这一项');
  if (!user.is_admin && item.deleted_by !== user.id) throw forbidden('只能恢复自己删除的文件');
  const share = item.share_id != null
    ? db.prepare('SELECT * FROM shares WHERE id = ?').get(item.share_id) : null;
  if (!share) throw bad('原共享已被移除，无法恢复');
  const parentRel = item.original_path.split('/').slice(0, -1).join('/');
  const { abs: parentAbs } = resolveInShare(share, parentRel, { mustExist: false });
  await fsp.mkdir(parentAbs, { recursive: true });
  // 目录可能是刚重建的，再校验一次真实路径包含
  const realParent = await fsp.realpath(parentAbs);
  if (!isInside(shareRealRoot(share), realParent)) throw forbidden('路径超出共享范围');
  const finalName = await uniquePath(parentAbs, item.name);
  const destAbs = path.join(parentAbs, finalName);
  await moveFile(path.join(TRASH_DIR, item.stored_rel), destAbs);
  await fsp.rmdir(path.join(TRASH_DIR, item.id)).catch(() => {});
  db.prepare('DELETE FROM trash WHERE id = ?').run(item.id);
  const rel = parentRel ? `${parentRel}/${finalName}` : finalName;
  const st = await fsp.stat(destAbs);
  indexOneFile(share, rel, st);
  audit(user, 'restore', `恢复 ${share.name}/${rel}`, req.socket.remoteAddress);
  sendJson(res, 200, { ok: true, path: rel });
}

async function handleTrashPurge(req, res) {
  const user = authenticate(req);
  requireAdmin(user);
  const body = await readJsonBody(req);
  const item = db.prepare('SELECT * FROM trash WHERE id = ?').get(String(body.id || ''));
  if (!item) throw notFound('回收站里没有这一项');
  await fsp.rm(path.join(TRASH_DIR, item.id), { recursive: true, force: true });
  db.prepare('DELETE FROM trash WHERE id = ?').run(item.id);
  audit(user, 'purge', `永久删除回收站文件 ${item.share_name}/${item.original_path}`, req.socket.remoteAddress);
  sendJson(res, 200, { ok: true });
}

async function handleFavorite(req, res) {
  const user = authenticate(req);
  const body = await readJsonBody(req);
  const share = getShareOr404(body.shareId);
  requirePerm(user, share, 'view');
  const { rel } = await statShareFile(share, body.path);
  if (body.favorite) {
    db.prepare('INSERT OR IGNORE INTO favorites (user_id, share_id, path, created_at) VALUES (?,?,?,?)')
      .run(user.id, share.id, rel, nowIso());
  } else {
    db.prepare('DELETE FROM favorites WHERE user_id = ? AND share_id = ? AND path = ?')
      .run(user.id, share.id, rel);
  }
  sendJson(res, 200, { ok: true, favorite: !!body.favorite });
}

// ---------- 管理端点 ----------
function adminShareObj(s) {
  return {
    id: s.id, name: s.name, path: s.path, createdAt: s.created_at,
    lastScanAt: s.last_scan_at, ...shareStats(s.id),
  };
}
function handleAdminShares(req, res) {
  const user = authenticate(req); requireAdmin(user);
  sendJson(res, 200, db.prepare('SELECT * FROM shares ORDER BY id').all().map(adminShareObj));
}
async function handleAdminAddShare(req, res) {
  const user = authenticate(req); requireAdmin(user);
  const body = await readJsonBody(req);
  const rawPath = typeof body.path === 'string' ? body.path.trim() : '';
  if (!rawPath) throw bad('请填写文件夹路径');
  const absPath = path.resolve(rawPath);
  const st = await fsp.stat(absPath).catch(() => null);
  if (!st) throw bad('这个路径不存在，请检查后重试');
  if (!st.isDirectory()) throw bad('这个路径不是文件夹');
  const real = await fsp.realpath(absPath);
  for (const s of db.prepare('SELECT * FROM shares').all()) {
    let existingReal;
    try { existingReal = fs.realpathSync(s.path); } catch { existingReal = path.resolve(s.path); }
    const eq = IS_WIN
      ? existingReal.toLowerCase() === real.toLowerCase()
      : existingReal === real;
    if (eq) throw bad('这个文件夹已经共享过了');
  }
  const name = (typeof body.name === 'string' && body.name.trim())
    ? body.name.trim().slice(0, 100)
    : path.basename(absPath) || absPath;
  const info = db.prepare('INSERT INTO shares (name, path, created_at) VALUES (?,?,?)')
    .run(name, absPath, nowIso());
  const share = db.prepare('SELECT * FROM shares WHERE id = ?').get(info.lastInsertRowid);
  realRootCache.set(share.id, real);
  await scanShare(share); // 添加后自动扫描建索引
  startWatch(share);
  audit(user, 'share_add', `添加共享「${name}」 ${absPath}`, req.socket.remoteAddress);
  sendJson(res, 200, adminShareObj(db.prepare('SELECT * FROM shares WHERE id = ?').get(share.id)));
}
function handleAdminRemoveShare(req, res, id) {
  const user = authenticate(req); requireAdmin(user);
  const share = getShareOr404(id);
  stopWatch(share.id);
  realRootCache.delete(share.id);
  cleanupTranscodeFor(share.id, null);
  db.prepare('DELETE FROM shares WHERE id = ?').run(share.id); // 级联清索引/权限/收藏，不动真实文件
  audit(user, 'share_remove', `移除共享「${share.name}」 ${share.path}`, req.socket.remoteAddress);
  sendJson(res, 200, { ok: true });
}
async function handleAdminRescan(req, res, id) {
  const user = authenticate(req); requireAdmin(user);
  const share = getShareOr404(id);
  realRootCache.delete(share.id);
  await scanShare(share);
  audit(user, 'share_rescan', `重新扫描共享「${share.name}」`, req.socket.remoteAddress);
  sendJson(res, 200, adminShareObj(db.prepare('SELECT * FROM shares WHERE id = ?').get(share.id)));
}

function adminUserObj(u) {
  return {
    id: u.id, username: u.username, displayName: u.display_name, isAdmin: !!u.is_admin,
    disabled: !!u.disabled, createdAt: u.created_at, lastLoginAt: u.last_login_at,
  };
}
function handleAdminUsers(req, res) {
  const user = authenticate(req); requireAdmin(user);
  sendJson(res, 200, db.prepare('SELECT * FROM users ORDER BY id').all().map(adminUserObj));
}
async function handleAdminCreateUser(req, res) {
  const user = authenticate(req); requireAdmin(user);
  const body = await readJsonBody(req);
  const { username, password, displayName } = validateCredentialsInput(body);
  const exists = db.prepare('SELECT id FROM users WHERE username = ?').get(username);
  if (exists) throw bad('用户名已存在');
  const info = db.prepare(
    'INSERT INTO users (username, display_name, pass_hash, is_admin, created_at) VALUES (?,?,?,?,?)')
    .run(username, displayName, hashPassword(password), body.isAdmin ? 1 : 0, nowIso());
  audit(user, 'user_create', `创建用户 ${username}${body.isAdmin ? '（管理员）' : ''}`, req.socket.remoteAddress);
  sendJson(res, 200, adminUserObj(db.prepare('SELECT * FROM users WHERE id = ?').get(info.lastInsertRowid)));
}
async function handleAdminPatchUser(req, res, id) {
  const user = authenticate(req); requireAdmin(user);
  const target = db.prepare('SELECT * FROM users WHERE id = ?').get(parseInt(id, 10));
  if (!target) throw notFound('用户不存在');
  const body = await readJsonBody(req);
  const changes = [];
  if (body.displayName !== undefined) {
    const dn = String(body.displayName).trim();
    if (!dn || dn.length > 50) throw bad('显示名称不正确');
    db.prepare('UPDATE users SET display_name = ? WHERE id = ?').run(dn, target.id);
    changes.push('改显示名');
  }
  if (body.disabled !== undefined) {
    if (target.id === user.id && body.disabled) throw bad('不能禁用自己');
    db.prepare('UPDATE users SET disabled = ? WHERE id = ?').run(body.disabled ? 1 : 0, target.id);
    if (body.disabled) db.prepare('DELETE FROM sessions WHERE user_id = ?').run(target.id);
    changes.push(body.disabled ? '禁用' : '启用');
  }
  if (body.isAdmin !== undefined) {
    if (target.id === user.id && !body.isAdmin) throw bad('不能取消自己的管理员权限');
    db.prepare('UPDATE users SET is_admin = ? WHERE id = ?').run(body.isAdmin ? 1 : 0, target.id);
    changes.push(body.isAdmin ? '设为管理员' : '取消管理员');
  }
  if (body.password !== undefined) {
    if (typeof body.password !== 'string' || body.password.length < 6) throw bad('密码至少 6 位');
    db.prepare('UPDATE users SET pass_hash = ? WHERE id = ?').run(hashPassword(body.password), target.id);
    db.prepare('DELETE FROM sessions WHERE user_id = ?').run(target.id); // 改密码后旧会话失效
    changes.push('重置密码');
  }
  audit(user, 'user_update', `修改用户 ${target.username}：${changes.join('、') || '无变化'}`, req.socket.remoteAddress);
  sendJson(res, 200, adminUserObj(db.prepare('SELECT * FROM users WHERE id = ?').get(target.id)));
}
function handleAdminDeleteUser(req, res, id) {
  const user = authenticate(req); requireAdmin(user);
  const target = db.prepare('SELECT * FROM users WHERE id = ?').get(parseInt(id, 10));
  if (!target) throw notFound('用户不存在');
  if (target.id === user.id) throw bad('不能删除自己');
  db.prepare('DELETE FROM users WHERE id = ?').run(target.id);
  audit(user, 'user_delete', `删除用户 ${target.username}`, req.socket.remoteAddress);
  sendJson(res, 200, { ok: true });
}

function handleAdminPermissions(req, res) {
  const user = authenticate(req); requireAdmin(user);
  const rows = db.prepare('SELECT * FROM permissions').all();
  sendJson(res, 200, rows.map(r => ({
    userId: r.user_id, shareId: r.share_id,
    view: !!r.can_view, download: !!r.can_download, upload: !!r.can_upload, delete: !!r.can_delete,
  })));
}
async function handleAdminPutPermission(req, res) {
  const user = authenticate(req); requireAdmin(user);
  const body = await readJsonBody(req);
  const target = db.prepare('SELECT * FROM users WHERE id = ?').get(parseInt(body.userId, 10));
  if (!target) throw notFound('用户不存在');
  const share = getShareOr404(body.shareId);
  const perms = {
    view: !!body.view, download: !!body.download, upload: !!body.upload, delete: !!body.delete,
  };
  db.prepare(`INSERT INTO permissions (user_id, share_id, can_view, can_download, can_upload, can_delete)
              VALUES (?,?,?,?,?,?)
              ON CONFLICT(user_id, share_id) DO UPDATE SET
                can_view = excluded.can_view, can_download = excluded.can_download,
                can_upload = excluded.can_upload, can_delete = excluded.can_delete`)
    .run(target.id, share.id, perms.view ? 1 : 0, perms.download ? 1 : 0, perms.upload ? 1 : 0, perms.delete ? 1 : 0);
  audit(user, 'permission_change',
    `权限 ${target.username} @「${share.name}」 view=${perms.view} download=${perms.download} upload=${perms.upload} delete=${perms.delete}`,
    req.socket.remoteAddress);
  sendJson(res, 200, { userId: target.id, shareId: share.id, ...perms });
}

async function handleAdminTranscode(req, res) {
  const user = authenticate(req); requireAdmin(user);
  const jobs = [...transcodeJobs.values()]
    .sort((a, b) => String(b.startedAt || b.finishedAt || '').localeCompare(String(a.startedAt || a.finishedAt || '')))
    .slice(0, 50);
  let cacheBytes = 0, cacheEntries = 0;
  for (const j of transcodeJobs.values()) {
    if (j.status === 'done') { cacheEntries++; cacheBytes += await dirSizeBytes(j.dir); }
  }
  sendJson(res, 200, {
    ffmpeg: { available: !!ffmpegPath, version: ffmpegVersion, path: ffmpegPath },
    settings: transcodeSettings(),
    cache: { bytes: cacheBytes, entries: cacheEntries },
    jobs: jobs.map(j => ({
      jobId: j.jobId, name: j.name, quality: j.quality, status: j.status,
      progress: j.progress ?? null, encoder: j.encoder || null,
      startedAt: j.startedAt, finishedAt: j.finishedAt, error: j.error || null,
    })),
  });
}
async function handleAdminTranscodeSettings(req, res) {
  const user = authenticate(req); requireAdmin(user);
  const body = await readJsonBody(req);
  if (body.enabled !== undefined) setSetting('transcode_enabled', body.enabled ? '1' : '0');
  if (body.hwAccel !== undefined) {
    setSetting('transcode_hw_accel', body.hwAccel ? '1' : '0');
    if (body.hwAccel) qsvBroken = false; // 管理员重新打开硬件加速时给 QSV 一次机会
  }
  if (body.defaultQuality !== undefined) {
    if (!QUALITY_PRESETS[String(body.defaultQuality)]) throw bad('默认清晰度不正确');
    setSetting('transcode_default_quality', String(body.defaultQuality));
  }
  if (body.maxCacheMB !== undefined) {
    const mb = parseInt(body.maxCacheMB, 10);
    if (!Number.isFinite(mb) || mb < 100 || mb > 102400) throw bad('缓存上限应在 100 MB 到 100 GB 之间');
    setSetting('transcode_max_cache_mb', String(mb));
  }
  audit(user, 'transcode_settings', `转码设置 ${JSON.stringify(transcodeSettings())}`, req.socket.remoteAddress);
  await enforceCacheCap();
  sendJson(res, 200, { settings: transcodeSettings() });
}
async function handleAdminTranscodeCacheClear(req, res) {
  const user = authenticate(req); requireAdmin(user);
  let freedBytes = 0;
  for (const job of [...transcodeJobs.values()]) {
    if (job.status === 'running' || job.status === 'queued') continue; // 正在转的不动
    freedBytes += await dirSizeBytes(job.dir);
    transcodeJobs.delete(job.jobId);
    await fsp.rm(job.dir, { recursive: true, force: true }).catch(() => {});
  }
  audit(user, 'transcode_cache_clear', `清理转码缓存，释放 ${freedBytes} 字节`, req.socket.remoteAddress);
  sendJson(res, 200, { ok: true, freedBytes });
}
async function handleAdminTranscodeJobCancel(req, res, jobId) {
  const user = authenticate(req); requireAdmin(user);
  const job = transcodeJobs.get(jobId);
  if (!job) throw notFound('转码任务不存在');
  await cancelTranscodeJob(job);
  audit(user, 'transcode_cancel', `取消转码 ${job.name} ${job.quality}p`, req.socket.remoteAddress);
  sendJson(res, 200, { ok: true });
}

function handleAdminStats(req, res) {
  const user = authenticate(req); requireAdmin(user);
  const one = (sql) => db.prepare(sql).get();
  sendJson(res, 200, {
    shares: one('SELECT COUNT(*) AS c FROM shares').c,
    users: one('SELECT COUNT(*) AS c FROM users').c,
    files: one('SELECT COUNT(*) AS c FROM files').c,
    totalSize: one('SELECT COALESCE(SUM(size),0) AS s FROM files').s,
    trashCount: one('SELECT COUNT(*) AS c FROM trash').c,
    trashSize: one('SELECT COALESCE(SUM(size),0) AS s FROM trash').s,
    uptimeSec: Math.floor(process.uptime()),
    lanUrls: lanUrls(),
    port: PORT,
    version: VERSION,
    dataDir: DATA_DIR,
  });
}
function handleAdminSessions(req, res) {
  const user = authenticate(req); requireAdmin(user);
  const rows = db.prepare(
    `SELECT s.*, u.username FROM sessions s JOIN users u ON u.id = s.user_id
     ORDER BY s.created_at DESC`).all();
  sendJson(res, 200, rows.map(r => ({
    id: r.id, userId: r.user_id, username: r.username,
    createdAt: r.created_at, expiresAt: r.expires_at,
    ip: r.ip, userAgent: r.user_agent, current: r.id === user.sessionId,
  })));
}
function handleAdminRevokeSession(req, res, id) {
  const user = authenticate(req); requireAdmin(user);
  const row = db.prepare(
    'SELECT s.id, u.username FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.id = ?')
    .get(parseInt(id, 10));
  if (!row) throw notFound('会话不存在');
  db.prepare('DELETE FROM sessions WHERE id = ?').run(row.id);
  audit(user, 'session_revoke', `吊销 ${row.username} 的会话 #${row.id}`, req.socket.remoteAddress);
  sendJson(res, 200, { ok: true });
}
function handleAdminLogs(req, res, url) {
  const user = authenticate(req); requireAdmin(user);
  const page = intParam(url.searchParams.get('page'), 1, 1, 100000);
  const pageSize = intParam(url.searchParams.get('pageSize'), 50, 1, 200);
  const total = db.prepare('SELECT COUNT(*) AS c FROM logs').get().c;
  const rows = db.prepare('SELECT * FROM logs ORDER BY id DESC LIMIT ? OFFSET ?')
    .all(pageSize, (page - 1) * pageSize);
  sendJson(res, 200, {
    items: rows.map(r => ({
      id: r.id, time: r.time, userId: r.user_id, username: r.username,
      action: r.action, detail: r.detail, ip: r.ip,
    })),
    total, page, pageSize,
  });
}

// ---------- 静态文件 / SPA ----------
const PLACEHOLDER_HTML = `<!DOCTYPE html><html lang="zh-CN"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1"><title>FamilyNAS</title></head>
<body style="font-family:system-ui,sans-serif;padding:40px 20px;text-align:center;color:#333">
<h1>FamilyNAS 服务已启动</h1>
<p>网页界面尚未构建。请在 web/ 目录执行 <code>npm install &amp;&amp; npm run build</code> 后刷新本页。</p>
<p>API 健康检查：<a href="/api/health">/api/health</a></p></body></html>`;

async function serveStatic(req, res, url) {
  let pathname;
  try { pathname = decodeURIComponent(url.pathname); } catch { throw bad('路径不正确'); }
  const indexFile = path.join(PUBLIC_DIR, 'index.html');
  const hasPublic = fs.existsSync(indexFile);
  if (pathname !== '/') {
    const abs = path.resolve(PUBLIC_DIR, '.' + pathname);
    if (isInside(path.resolve(PUBLIC_DIR), abs)) {
      const st = await fsp.stat(abs).catch(() => null);
      if (st && st.isFile()) {
        const isAsset = pathname.startsWith('/assets/');
        res.writeHead(200, {
          'Content-Type': mimeOf(pathname),
          'Content-Length': st.size,
          'Cache-Control': isAsset ? 'public, max-age=31536000, immutable' : 'no-cache',
        });
        if (req.method === 'HEAD') return res.end();
        const stream = fs.createReadStream(abs);
        stream.on('error', () => res.destroy());
        req.on('close', () => stream.destroy());
        return stream.pipe(res);
      }
    }
  }
  // SPA fallback
  if (!hasPublic) {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    return res.end(PLACEHOLDER_HTML);
  }
  const data = await fsp.readFile(indexFile);
  res.writeHead(200, {
    'Content-Type': 'text/html; charset=utf-8', 'Content-Length': data.length,
    'Cache-Control': 'no-cache',
  });
  res.end(req.method === 'HEAD' ? undefined : data);
}

// ---------- 路由 ----------
const routes = [
  ['GET', /^\/api\/health$/, (req, res) => handleHealth(req, res)],
  ['POST', /^\/api\/setup$/, handleSetup],
  ['POST', /^\/api\/login$/, handleLogin],
  ['POST', /^\/api\/logout$/, (req, res) => handleLogout(req, res)],
  ['GET', /^\/api\/me$/, (req, res) => handleMe(req, res)],
  ['GET', /^\/api\/shares$/, (req, res) => handleShares(req, res)],
  ['GET', /^\/api\/browse$/, handleBrowse],
  ['GET', /^\/api\/category\/(video|image|audio|document|recent|favorite)$/,
    (req, res, url, m) => handleCategory(req, res, url, m[1])],
  ['GET', /^\/api\/search$/, (req, res, url) => handleSearch(req, res, url)],
  ['GET', /^\/api\/file\/meta$/, handleMeta],
  ['GET', /^\/api\/file\/content$/, handleContent],
  ['HEAD', /^\/api\/file\/content$/, handleContent],
  ['GET', /^\/api\/file\/thumb$/, handleThumb],
  ['POST', /^\/api\/upload$/, handleUpload],
  ['POST', /^\/api\/file\/delete$/, handleDelete],
  ['GET', /^\/api\/trash$/, (req, res) => handleTrashList(req, res)],
  ['POST', /^\/api\/trash\/restore$/, handleTrashRestore],
  ['POST', /^\/api\/trash\/purge$/, handleTrashPurge],
  ['POST', /^\/api\/favorite$/, handleFavorite],
  ['POST', /^\/api\/transcode\/start$/, handleTranscodeStart],
  ['GET', /^\/api\/transcode\/status$/, handleTranscodeStatus],
  ['POST', /^\/api\/transcode\/cancel$/, handleTranscodeCancel],
  ['GET', /^\/api\/hls\/([a-f0-9]{40})\/(index\.m3u8|seg_\d{5}\.ts)$/,
    (req, res, url, m) => handleHls(req, res, url, m[1], m[2])],
  ['HEAD', /^\/api\/hls\/([a-f0-9]{40})\/(seg_\d{5}\.ts)$/,
    (req, res, url, m) => handleHls(req, res, url, m[1], m[2])],
  ['GET', /^\/api\/subtitle$/, handleSubtitle],
  ['GET', /^\/api\/admin\/shares$/, (req, res) => handleAdminShares(req, res)],
  ['POST', /^\/api\/admin\/shares$/, handleAdminAddShare],
  ['DELETE', /^\/api\/admin\/shares\/(\d+)$/, (req, res, url, m) => handleAdminRemoveShare(req, res, m[1])],
  ['POST', /^\/api\/admin\/shares\/(\d+)\/rescan$/, (req, res, url, m) => handleAdminRescan(req, res, m[1])],
  ['GET', /^\/api\/admin\/users$/, (req, res) => handleAdminUsers(req, res)],
  ['POST', /^\/api\/admin\/users$/, handleAdminCreateUser],
  ['PATCH', /^\/api\/admin\/users\/(\d+)$/, (req, res, url, m) => handleAdminPatchUser(req, res, m[1])],
  ['DELETE', /^\/api\/admin\/users\/(\d+)$/, (req, res, url, m) => handleAdminDeleteUser(req, res, m[1])],
  ['GET', /^\/api\/admin\/permissions$/, (req, res) => handleAdminPermissions(req, res)],
  ['PUT', /^\/api\/admin\/permissions$/, handleAdminPutPermission],
  ['GET', /^\/api\/admin\/stats$/, (req, res) => handleAdminStats(req, res)],
  ['GET', /^\/api\/admin\/sessions$/, (req, res) => handleAdminSessions(req, res)],
  ['DELETE', /^\/api\/admin\/sessions\/(\d+)$/, (req, res, url, m) => handleAdminRevokeSession(req, res, m[1])],
  ['GET', /^\/api\/admin\/logs$/, (req, res, url) => handleAdminLogs(req, res, url)],
  ['GET', /^\/api\/admin\/transcode$/, handleAdminTranscode],
  ['PUT', /^\/api\/admin\/transcode\/settings$/, handleAdminTranscodeSettings],
  ['POST', /^\/api\/admin\/transcode\/cache\/clear$/, handleAdminTranscodeCacheClear],
  ['POST', /^\/api\/admin\/transcode\/jobs\/([a-f0-9]{40})\/cancel$/,
    (req, res, url, m) => handleAdminTranscodeJobCancel(req, res, m[1])],
];

const server = http.createServer(async (req, res) => {
  securityHeaders(res);
  try {
    const url = new URL(req.url, 'http://localhost');
    if (url.pathname.startsWith('/api/')) {
      for (const [method, pattern, handler] of routes) {
        if (req.method !== method) continue;
        const m = pattern.exec(url.pathname);
        if (m) { await handler(req, res, url, m); return; }
      }
      throw notFound('接口不存在');
    }
    if (req.method === 'GET' || req.method === 'HEAD') return await serveStatic(req, res, url);
    throw notFound('不存在');
  } catch (e) {
    if (res.headersSent) { res.destroy(); return; }
    if (e instanceof ApiError) {
      sendJson(res, e.status, { error: e.message, code: e.code });
    } else {
      console.error('服务器内部错误', e);
      sendJson(res, 500, { error: '服务器出错了，请稍后再试', code: 'INTERNAL' });
    }
  }
});

// 启动：恢复已有共享的目录监听 + 转码缓存登记
for (const share of db.prepare('SELECT * FROM shares').all()) startWatch(share);
loadTranscodeCache().catch(err => console.error('加载转码缓存失败', err));

server.listen(PORT, '0.0.0.0', () => {
  console.log('==============================================');
  console.log(`  FamilyNAS 家庭云盘已启动 (v${VERSION})`);
  console.log(`  本机访问:   http://localhost:${PORT}`);
  const urls = lanUrls();
  if (urls.length) {
    console.log('  局域网访问（手机/家人设备用这个地址）:');
    for (const u of urls) console.log(`    ${u}`);
  } else {
    console.log('  未检测到局域网地址，请检查网络连接');
  }
  console.log(`  数据目录:   ${DATA_DIR}`);
  console.log(`  ffmpeg:     ${ffmpegPath ? `${ffmpegVersion || '可用'} (${ffmpegPath})` : '未找到，转码不可用，视频仅直放、图片用原图预览'}`);
  const { c } = db.prepare('SELECT COUNT(*) AS c FROM users').get();
  if (c === 0) console.log('  首次使用：打开上面的地址创建管理员账号');
  console.log('==============================================');
});
