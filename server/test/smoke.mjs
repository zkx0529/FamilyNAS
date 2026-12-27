// FamilyNAS 端到端冒烟测试：node server/test/smoke.mjs
// 起一个临时端口的服务端 + 临时数据目录 + 临时共享，跑完整流程后清理。
// 本文件中的账号密码均为临时测试夹具（临时数据库，跑完删除），不是真实凭据。
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const SERVER_ENTRY = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../src/index.js');
const PORT = 18000 + Math.floor(Math.random() * 2000);
const BASE = `http://127.0.0.1:${PORT}`;

let passed = 0, failed = 0;
const failures = [];
function check(name, cond, extra = '') {
  if (cond) { passed++; console.log(`  ✓ ${name}`); }
  else { failed++; failures.push(`${name} ${extra}`); console.log(`  ✗ ${name} ${extra}`); }
}

async function req(method, p, { token, cookie, body, raw, headers = {} } = {}) {
  const h = { ...headers };
  if (token) h.Authorization = `Bearer ${token}`;
  if (cookie) h.Cookie = cookie;
  let payload;
  if (raw !== undefined) payload = raw;
  else if (body !== undefined) { h['Content-Type'] = 'application/json'; payload = JSON.stringify(body); }
  const res = await fetch(BASE + p, { method, headers: h, body: payload });
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch { /* 非 JSON */ }
  return { status: res.status, json, text, headers: res.headers };
}

const tmpRoot = await fsp.mkdtemp(path.join(os.tmpdir(), 'familynas-test-'));
const dataDir = path.join(tmpRoot, 'data');
const shareDir = path.join(tmpRoot, 'share');
const outsideDir = path.join(tmpRoot, 'outside');
await fsp.mkdir(path.join(shareDir, '子目录'), { recursive: true });
await fsp.mkdir(outsideDir, { recursive: true });

// 夹具文件
const hasFfmpeg = spawnSync('ffmpeg', ['-version']).status === 0;
if (hasFfmpeg) {
  spawnSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc=duration=2:size=320x240:rate=10',
    '-pix_fmt', 'yuv420p', '-y', path.join(shareDir, '测试视频.mp4')]);
  spawnSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'color=c=red:size=200x150',
    '-frames:v', '1', '-y', path.join(shareDir, '照片.jpg')]);
} else {
  await fsp.writeFile(path.join(shareDir, '测试视频.mp4'), Buffer.alloc(5000, 7));
  await fsp.writeFile(path.join(shareDir, '照片.jpg'), Buffer.alloc(3000, 9));
}
// 1x1 PNG
const png1x1 = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8Xw8AAwMCAO+ip1sAAAAASUVORK5CYII=', 'base64');
await fsp.writeFile(path.join(shareDir, '小图.png'), png1x1);
await fsp.writeFile(path.join(shareDir, '歌曲.mp3'), Buffer.alloc(4000, 3));
await fsp.writeFile(path.join(shareDir, '说明.txt'), '你好，FamilyNAS！\n这是测试文本。');
await fsp.writeFile(path.join(shareDir, '文档.pdf'),
  '%PDF-1.4\n1 0 obj<</Type/Catalog>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF\n');
await fsp.writeFile(path.join(shareDir, '子目录', '嵌套文件.txt'), 'nested');
await fsp.writeFile(path.join(shareDir, '.hidden'), 'secret-dotfile');
await fsp.writeFile(path.join(outsideDir, '机密.txt'), 'TOP-SECRET-OUTSIDE');
// 指向共享外的符号链接
let symlinkOk = true;
try { await fsp.symlink(path.join(outsideDir, '机密.txt'), path.join(shareDir, '逃逸链接.txt')); }
catch { symlinkOk = false; }

const server = spawn(process.execPath, [SERVER_ENTRY], {
  env: { ...process.env, PORT: String(PORT), NAS_DATA_DIR: dataDir },
  stdio: ['ignore', 'pipe', 'pipe'],
});
let serverLog = '';
server.stdout.on('data', d => { serverLog += d; });
server.stderr.on('data', d => { serverLog += d; });

async function waitHealth() {
  for (let i = 0; i < 100; i++) {
    try {
      const r = await fetch(`${BASE}/api/health`);
      if (r.ok) return await r.json();
    } catch { /* 还没起来 */ }
    await new Promise(r => setTimeout(r, 200));
  }
  throw new Error('服务端启动超时\n' + serverLog);
}

try {
  console.log(`FamilyNAS 冒烟测试（端口 ${PORT}，ffmpeg=${hasFfmpeg}）`);
  const health = await waitHealth();
  check('health ok + setupRequired', health.ok === true && health.setupRequired === true, JSON.stringify(health));

  // 初始化
  const setup = await req('POST', '/api/setup', { body: { username: 'admin', password: 'admin123', displayName: '管理员' } });
  check('setup 创建管理员返回 token', setup.status === 200 && !!setup.json.token && setup.json.user.isAdmin === true,
    `${setup.status} ${setup.text}`);
  const adminToken = setup.json.token;
  const adminCookie = (setup.headers.get('set-cookie') || '').split(';')[0];
  check('setup 设置 nas_session cookie', adminCookie.startsWith('nas_session='));

  const setup2 = await req('POST', '/api/setup', { body: { username: 'evil', password: 'evil1234', displayName: 'x' } });
  check('第二次 setup 被拒 403', setup2.status === 403, `${setup2.status}`);

  const health2 = await req('GET', '/api/health');
  check('setup 后 setupRequired=false', health2.json.setupRequired === false);

  // 登录
  const badLogin = await req('POST', '/api/login', { body: { username: 'admin', password: 'wrong-pass' } });
  check('错误密码登录 401', badLogin.status === 401, `${badLogin.status}`);
  const login = await req('POST', '/api/login', { body: { username: 'admin', password: 'admin123' } });
  check('正确登录 200', login.status === 200 && !!login.json.token);
  const me = await req('GET', '/api/me', { token: adminToken });
  check('/api/me', me.status === 200 && me.json.username === 'admin');
  const noAuth = await req('GET', '/api/me');
  check('无 token 访问 /api/me 401', noAuth.status === 401);

  // 添加共享 + 浏览
  const addShare = await req('POST', '/api/admin/shares', { token: adminToken, body: { name: '测试共享', path: shareDir } });
  check('添加共享并扫描', addShare.status === 200 && addShare.json.fileCount >= 6,
    `${addShare.status} ${addShare.text}`);
  const shareId = addShare.json.id;
  const badShare = await req('POST', '/api/admin/shares', { token: adminToken, body: { name: 'x', path: path.join(tmpRoot, '不存在') } });
  check('添加不存在路径 400', badShare.status === 400, `${badShare.status}`);

  const shares = await req('GET', '/api/shares', { token: adminToken });
  check('shares 列表', shares.status === 200 && shares.json.length === 1 && shares.json[0].permissions.delete === true);

  const browse = await req('GET', `/api/browse?shareId=${shareId}&path=`, { token: adminToken });
  const names = (browse.json.entries || []).map(e => e.name);
  check('browse 列出夹具', browse.status === 200 && names.includes('测试视频.mp4') && names.includes('照片.jpg') && names.includes('子目录'),
    names.join(','));
  check('browse 目录在前', browse.json.entries[0].isDir === true);
  check('browse 不显示点文件', !names.includes('.hidden'));
  if (symlinkOk) check('browse 不显示逃逸符号链接', !names.includes('逃逸链接.txt'));

  const browseSub = await req('GET', `/api/browse?shareId=${shareId}&path=${encodeURIComponent('子目录')}`, { token: adminToken });
  check('browse 子目录', browseSub.status === 200 && browseSub.json.entries.some(e => e.name === '嵌套文件.txt'));

  // 分类 / 搜索
  const catVideo = await req('GET', '/api/category/video', { token: adminToken });
  check('category/video', catVideo.json.total >= 1 && catVideo.json.items[0].name === '测试视频.mp4',
    JSON.stringify(catVideo.json).slice(0, 200));
  const catImage = await req('GET', '/api/category/image', { token: adminToken });
  check('category/image 含 jpg+png', catImage.json.total >= 2);
  const catRecent = await req('GET', '/api/category/recent?pageSize=5', { token: adminToken });
  check('category/recent', catRecent.json.total >= 6 && catRecent.json.items.length === 5);
  const search = await req('GET', `/api/search?q=${encodeURIComponent('视频')}`, { token: adminToken });
  check('search 找到文件', search.json.total === 1 && search.json.items[0].name === '测试视频.mp4',
    JSON.stringify(search.json).slice(0, 200));
  const searchType = await req('GET', '/api/search?q=&type=audio', { token: adminToken });
  check('search type=audio', searchType.json.total === 1 && searchType.json.items[0].name === '歌曲.mp3');

  // meta / content / Range / cookie
  const meta = await req('GET', `/api/file/meta?shareId=${shareId}&path=${encodeURIComponent('说明.txt')}`, { token: adminToken });
  check('file/meta', meta.status === 200 && meta.json.category === 'document' && !!meta.json.permissions);
  const content = await req('GET', `/api/file/content?shareId=${shareId}&path=${encodeURIComponent('说明.txt')}`, { token: adminToken });
  check('file/content 文本', content.status === 200 && content.text.includes('FamilyNAS'));
  const contentCookie = await req('GET', `/api/file/content?shareId=${shareId}&path=${encodeURIComponent('说明.txt')}`, { cookie: adminCookie });
  check('file/content cookie 鉴权', contentCookie.status === 200);
  const writeCookieOnly = await req('POST', '/api/favorite', { cookie: adminCookie, body: { shareId, path: '说明.txt', favorite: true } });
  check('写操作仅 cookie 被拒 401', writeCookieOnly.status === 401, `${writeCookieOnly.status}`);

  const videoPath = path.join(shareDir, '测试视频.mp4');
  const videoBytes = await fsp.readFile(videoPath);
  const range = await fetch(`${BASE}/api/file/content?shareId=${shareId}&path=${encodeURIComponent('测试视频.mp4')}`, {
    headers: { Authorization: `Bearer ${adminToken}`, Range: 'bytes=10-109' },
  });
  const rangeBuf = Buffer.from(await range.arrayBuffer());
  check('Range 206 + Content-Range', range.status === 206 &&
    range.headers.get('content-range') === `bytes 10-109/${videoBytes.length}`,
    `${range.status} ${range.headers.get('content-range')}`);
  check('Range 字节正确', rangeBuf.equals(videoBytes.subarray(10, 110)));
  const rangeSuffix = await fetch(`${BASE}/api/file/content?shareId=${shareId}&path=${encodeURIComponent('测试视频.mp4')}`, {
    headers: { Authorization: `Bearer ${adminToken}`, Range: 'bytes=-50' },
  });
  const suffixBuf = Buffer.from(await rangeSuffix.arrayBuffer());
  check('Range 后缀范围', rangeSuffix.status === 206 && suffixBuf.equals(videoBytes.subarray(videoBytes.length - 50)));

  // 缩略图
  const thumb = await fetch(`${BASE}/api/file/thumb?shareId=${shareId}&path=${encodeURIComponent('照片.jpg')}&w=160`,
    { headers: { Cookie: adminCookie } });
  const thumbBuf = Buffer.from(await thumb.arrayBuffer());
  check('图片缩略图 200', thumb.status === 200 && thumbBuf.length > 0, `${thumb.status}`);
  if (hasFfmpeg) {
    check('缩略图是 JPEG', thumbBuf[0] === 0xff && thumbBuf[1] === 0xd8);
    const vthumb = await fetch(`${BASE}/api/file/thumb?shareId=${shareId}&path=${encodeURIComponent('测试视频.mp4')}`,
      { headers: { Authorization: `Bearer ${adminToken}` } });
    const vbuf = Buffer.from(await vthumb.arrayBuffer());
    check('视频封面缩略图 JPEG', vthumb.status === 200 && vbuf[0] === 0xff && vbuf[1] === 0xd8, `${vthumb.status}`);
  }
  const thumbTxt = await req('GET', `/api/file/thumb?shareId=${shareId}&path=${encodeURIComponent('说明.txt')}`, { token: adminToken });
  check('文本文件缩略图 404', thumbTxt.status === 404);

  // 路径穿越攻击
  const attacks = [
    '../outside/机密.txt',
    '..%2foutside%2f机密.txt',
    '%2e%2e%2foutside%2f机密.txt',
    '/etc/passwd',
    'C:\\Windows\\win.ini',
    '子目录/../../outside/机密.txt',
  ];
  for (const atk of attacks) {
    const r = await req('GET', `/api/file/content?shareId=${shareId}&path=${atk}`, { token: adminToken });
    check(`穿越被拦: ${atk}`, [400, 403, 404].includes(r.status) && !r.text.includes('TOP-SECRET'),
      `${r.status} ${r.text.slice(0, 80)}`);
  }
  if (symlinkOk) {
    const r = await req('GET', `/api/file/content?shareId=${shareId}&path=${encodeURIComponent('逃逸链接.txt')}`, { token: adminToken });
    check('符号链接逃逸被拦', [400, 403, 404].includes(r.status) && !r.text.includes('TOP-SECRET'),
      `${r.status} ${r.text.slice(0, 80)}`);
  }

  // 受限用户：仅 view
  const mkUser = await req('POST', '/api/admin/users', { token: adminToken, body: { username: 'mom', password: 'mom12345', displayName: '妈妈' } });
  check('管理员创建用户', mkUser.status === 200, `${mkUser.status} ${mkUser.text}`);
  const momId = mkUser.json.id;
  const setPerm = await req('PUT', '/api/admin/permissions', {
    token: adminToken,
    body: { userId: momId, shareId, view: true, download: false, upload: false, delete: false },
  });
  check('设置 view-only 权限', setPerm.status === 200);
  const momLogin = await req('POST', '/api/login', { body: { username: 'mom', password: 'mom12345' } });
  const momToken = momLogin.json.token;
  check('受限用户登录', momLogin.status === 200 && momLogin.json.user.isAdmin === false);

  const momPreview = await req('GET', `/api/file/content?shareId=${shareId}&path=${encodeURIComponent('说明.txt')}`, { token: momToken });
  check('view-only 可预览', momPreview.status === 200);
  const momDownload = await req('GET', `/api/file/content?shareId=${shareId}&path=${encodeURIComponent('说明.txt')}&download=1`, { token: momToken });
  check('view-only 下载被拒 403', momDownload.status === 403, `${momDownload.status}`);
  const momUpload = await req('POST', `/api/upload?shareId=${shareId}&path=&name=${encodeURIComponent('偷传.txt')}`,
    { token: momToken, raw: 'x' });
  check('view-only 上传被拒 403', momUpload.status === 403, `${momUpload.status}`);
  const momDelete = await req('POST', '/api/file/delete', { token: momToken, body: { shareId, path: '说明.txt' } });
  check('view-only 删除被拒 403', momDelete.status === 403, `${momDelete.status}`);
  const momAdmin = await req('GET', '/api/admin/stats', { token: momToken });
  check('非管理员访问 admin 接口 403', momAdmin.status === 403, `${momAdmin.status}`);
  const momAdminUsers = await req('POST', '/api/admin/users', { token: momToken, body: { username: 'hacker', password: 'hacker123' } });
  check('非管理员建用户 403', momAdminUsers.status === 403);

  // 无权限用户：完全不可见
  const mkUser2 = await req('POST', '/api/admin/users', { token: adminToken, body: { username: 'guest', password: 'guest123', displayName: '客人' } });
  const guestId = mkUser2.json.id;
  await req('PUT', '/api/admin/permissions', {
    token: adminToken,
    body: { userId: guestId, shareId, view: false, download: false, upload: false, delete: false },
  });
  const guestLogin = await req('POST', '/api/login', { body: { username: 'guest', password: 'guest123' } });
  const guestToken = guestLogin.json.token;
  const guestShares = await req('GET', '/api/shares', { token: guestToken });
  check('无权限用户 shares 为空', guestShares.json.length === 0);
  const guestBrowse = await req('GET', `/api/browse?shareId=${shareId}&path=`, { token: guestToken });
  check('无权限用户 browse 403', guestBrowse.status === 403);
  const guestCat = await req('GET', '/api/category/video', { token: guestToken });
  check('无权限用户 category 为空', guestCat.json.total === 0);
  const guestSearch = await req('GET', `/api/search?q=${encodeURIComponent('视频')}`, { token: guestToken });
  check('无权限用户 search 为空', guestSearch.json.total === 0);
  const guestContent = await req('GET', `/api/file/content?shareId=${shareId}&path=${encodeURIComponent('说明.txt')}`, { token: guestToken });
  check('无权限用户 content 403', guestContent.status === 403);

  // 上传（管理员）+ 重名后缀 + 搜索可见
  const up = await req('POST', `/api/upload?shareId=${shareId}&path=${encodeURIComponent('子目录')}&name=${encodeURIComponent('新上传.txt')}`,
    { token: adminToken, raw: 'uploaded-content' });
  check('管理员上传成功', up.status === 200 && up.json.name === '新上传.txt', `${up.status} ${up.text}`);
  const upSearch = await req('GET', `/api/search?q=${encodeURIComponent('新上传')}`, { token: adminToken });
  check('上传后搜索可见', upSearch.json.total === 1);
  const upAgain = await req('POST', `/api/upload?shareId=${shareId}&path=${encodeURIComponent('子目录')}&name=${encodeURIComponent('新上传.txt')}`,
    { token: adminToken, raw: 'second' });
  check('重名上传自动加后缀', upAgain.status === 200 && upAgain.json.name === '新上传 (1).txt', upAgain.text);
  const upEvil = await req('POST', `/api/upload?shareId=${shareId}&path=&name=${encodeURIComponent('../../evil.txt')}`,
    { token: adminToken, raw: 'evil' });
  check('上传文件名清洗（不逃逸）', upEvil.status === 200 && !upEvil.json.path.includes('..') &&
    fs.existsSync(path.join(shareDir, 'evil.txt')) && !fs.existsSync(path.join(tmpRoot, 'evil.txt')),
    upEvil.text);

  // 收藏
  const fav = await req('POST', '/api/favorite', { token: adminToken, body: { shareId, path: '照片.jpg', favorite: true } });
  check('收藏文件', fav.status === 200 && fav.json.favorite === true);
  const catFav = await req('GET', '/api/category/favorite', { token: adminToken });
  check('category/favorite', catFav.json.total === 1 && catFav.json.items[0].name === '照片.jpg' && catFav.json.items[0].favorite === true);
  await req('POST', '/api/favorite', { token: adminToken, body: { shareId, path: '照片.jpg', favorite: false } });
  const catFav2 = await req('GET', '/api/category/favorite', { token: adminToken });
  check('取消收藏', catFav2.json.total === 0);

  // 删除 -> 回收站 -> 恢复
  const del = await req('POST', '/api/file/delete', { token: adminToken, body: { shareId, path: '子目录/新上传.txt' } });
  check('删除到回收站', del.status === 200 && !!del.json.trashId, del.text);
  const trashId = del.json.trashId;
  check('原文件已移走', !fs.existsSync(path.join(shareDir, '子目录', '新上传.txt')));
  const searchAfterDel = await req('GET', `/api/search?q=${encodeURIComponent('新上传.txt')}`, { token: adminToken });
  check('删除后搜索只剩副本', searchAfterDel.json.items.every(i => i.name !== '新上传.txt'));
  const trashList = await req('GET', '/api/trash', { token: adminToken });
  check('回收站列表', trashList.json.some(t => t.id === trashId && t.name === '新上传.txt'));
  const momTrash = await req('GET', '/api/trash', { token: momToken });
  check('普通用户看不到别人删的回收站', !momTrash.json.some(t => t.id === trashId));
  const momRestore = await req('POST', '/api/trash/restore', { token: momToken, body: { id: trashId } });
  check('普通用户不能恢复别人删的文件', momRestore.status === 403, `${momRestore.status}`);
  const restore = await req('POST', '/api/trash/restore', { token: adminToken, body: { id: trashId } });
  check('恢复文件', restore.status === 200 && fs.existsSync(path.join(shareDir, '子目录', '新上传.txt')), restore.text);
  const searchAfterRestore = await req('GET', `/api/search?q=${encodeURIComponent('新上传.txt')}`, { token: adminToken });
  check('恢复后搜索可见', searchAfterRestore.json.items.some(i => i.name === '新上传.txt'));

  // purge 仅管理员
  const del2 = await req('POST', '/api/file/delete', { token: adminToken, body: { shareId, path: 'evil.txt' } });
  const momPurge = await req('POST', '/api/trash/purge', { token: momToken, body: { id: del2.json.trashId } });
  check('非管理员 purge 403', momPurge.status === 403);
  const purge = await req('POST', '/api/trash/purge', { token: adminToken, body: { id: del2.json.trashId } });
  check('管理员 purge', purge.status === 200);
  const trashAfterPurge = await req('GET', '/api/trash', { token: adminToken });
  check('purge 后回收站无此项', !trashAfterPurge.json.some(t => t.id === del2.json.trashId));

  // 会话吊销
  const momLogin2 = await req('POST', '/api/login', { body: { username: 'mom', password: 'mom12345' } });
  const momToken2 = momLogin2.json.token;
  const sessions = await req('GET', '/api/admin/sessions', { token: adminToken });
  check('会话列表含 current 标记', sessions.json.some(s => s.current === true) && sessions.json.length >= 3);
  const momSessions = sessions.json.filter(s => s.username === 'mom');
  for (const s of momSessions) {
    await req('DELETE', `/api/admin/sessions/${s.id}`, { token: adminToken });
  }
  const momAfterRevoke = await req('GET', '/api/me', { token: momToken2 });
  check('吊销后 token 失效 401', momAfterRevoke.status === 401, `${momAfterRevoke.status}`);

  // 登录限流
  let lastStatus = 0;
  for (let i = 0; i < 6; i++) {
    const r = await req('POST', '/api/login', { body: { username: 'guest', password: 'bad-password' } });
    lastStatus = r.status;
  }
  check('连续失败登录被限流 429', lastStatus === 429, `${lastStatus}`);

  // 管理接口杂项
  const stats = await req('GET', '/api/admin/stats', { token: adminToken });
  check('admin/stats', stats.status === 200 && stats.json.shares === 1 && stats.json.users === 3 &&
    Array.isArray(stats.json.lanUrls) && stats.json.port === PORT, JSON.stringify(stats.json).slice(0, 200));
  const logs = await req('GET', '/api/admin/logs?page=1&pageSize=100', { token: adminToken });
  check('admin/logs 有审计记录', logs.json.total >= 10 && logs.json.items.some(l => l.action === 'upload'));
  const permsList = await req('GET', '/api/admin/permissions', { token: adminToken });
  check('admin/permissions 列表', permsList.json.length === 2);
  const rescan = await req('POST', `/api/admin/shares/${shareId}/rescan`, { token: adminToken });
  check('admin rescan', rescan.status === 200 && rescan.json.fileCount >= 6);
  const disableSelf = await req('PATCH', '/api/admin/users/1', { token: adminToken, body: { disabled: true } });
  check('不能禁用自己', disableSelf.status === 400);
  const deleteSelf = await req('DELETE', '/api/admin/users/1', { token: adminToken });
  check('不能删除自己', deleteSelf.status === 400);

  // 登出
  const logout = await req('POST', '/api/logout', { token: adminToken });
  check('登出', logout.status === 200);
  const meAfterLogout = await req('GET', '/api/me', { token: adminToken });
  check('登出后 token 失效', meAfterLogout.status === 401);

  // SPA / 静态占位
  const root = await fetch(BASE + '/');
  const rootText = await root.text();
  check('GET / 返回 HTML', root.status === 200 && rootText.includes('FamilyNAS'));
} catch (e) {
  failed++;
  failures.push('异常: ' + e.message);
  console.error('测试异常', e);
  console.error('--- server log ---\n' + serverLog);
} finally {
  server.kill('SIGKILL');
  await fsp.rm(tmpRoot, { recursive: true, force: true }).catch(() => {});
}

console.log(`\n结果: ${passed} 通过, ${failed} 失败`);
if (failures.length) {
  console.log('失败项:');
  for (const f of failures) console.log('  - ' + f);
}
process.exit(failed ? 1 : 0);
