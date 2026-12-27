// FamilyNAS v2 转码测试：node server/test/transcode.mjs
// 临时服务端 + 临时共享：HEVC MKV（浏览器播不了）走转码 HLS 全流程 + 字幕 + 权限 + 降级。
// 本文件中的账号密码均为临时测试夹具（临时数据库，跑完删除），不是真实凭据。
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const SERVER_ENTRY = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../src/index.js');

let passed = 0, failed = 0;
const failures = [];
function check(name, cond, extra = '') {
  if (cond) { passed++; console.log(`  ✓ ${name}`); }
  else { failed++; failures.push(name); console.log(`  ✗ ${name} ${extra}`); }
}
const sleep = (ms) => new Promise(r => setTimeout(r, ms));

if (spawnSync('ffmpeg', ['-version']).status !== 0) {
  console.log('本机无 ffmpeg，跳过转码测试');
  process.exit(0);
}


// 异步生成夹具（spawnSync 在本环境偶发挂死，改异步 + 超时）
function genFixture(args) {
  return new Promise((resolve) => {
    const proc = spawn('ffmpeg', args, { stdio: ['ignore', 'ignore', 'pipe'] });
    let err = '';
    proc.stderr.on('data', d => { err += d; });
    const timer = setTimeout(() => { try { proc.kill('SIGKILL'); } catch { /* ignore */ } }, 90000);
    proc.on('error', (e) => { clearTimeout(timer); resolve({ status: -1, stderr: String(e) }); });
    proc.on('close', (code) => { clearTimeout(timer); resolve({ status: code, stderr: err }); });
  });
}

const tmpRoot = await fsp.mkdtemp(path.join(os.tmpdir(), 'familynas-transcode-test-'));
const shareDir = path.join(tmpRoot, 'share');
await fsp.mkdir(shareDir, { recursive: true });

// 夹具 1：MPEG-4 + AAC + 内嵌字幕的 MKV（浏览器无法直放；HEVC 真机证明在 PC 上做，VM 的 libx265 偶发死锁）+ 外挂中文字幕
const srtText = '1\n00:00:00,500 --> 00:00:02,500\n你好，家庭影院！\n\n2\n00:00:03,000 --> 00:00:05,500\n这是内嵌字幕测试。\n';
await fsp.writeFile(path.join(tmpRoot, 'emb.srt'), srtText);
let r = await genFixture( ['-nostdin', '-v', 'error',
  '-f', 'lavfi', '-i', 'testsrc2=duration=6:size=640x360:rate=15',
  '-f', 'lavfi', '-i', 'sine=frequency=440:duration=6',
  '-i', path.join(tmpRoot, 'emb.srt'),
  '-map', '0:v', '-map', '1:a', '-map', '2:s',
  '-c:v', 'mpeg4', '-q:v', '5', '-pix_fmt', 'yuv420p',
  '-c:a', 'aac', '-c:s', 'srt',
  '-metadata:s:s:0', 'language=chi', '-shortest', '-y',
  path.join(shareDir, '电影.mkv')]);
if (r.status !== 0) { console.error('夹具生成失败', r.status, r.stderr); process.exit(1); }
await fsp.writeFile(path.join(shareDir, '电影.zh.srt'),
  '1\n00:00:00,500 --> 00:00:02,500\n外挂字幕你好！\n');
// 夹具 2：H.264 MP4（可直放）
r = await genFixture( ['-nostdin', '-v', 'error',
  '-f', 'lavfi', '-i', 'testsrc2=duration=4:size=640x360:rate=15',
  '-f', 'lavfi', '-i', 'sine=frequency=660:duration=4',
  '-map', '0:v', '-map', '1:a', '-c:v', 'libx264', '-preset', 'ultrafast',
  '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', '-y',
  path.join(shareDir, '直放.mp4')]);
if (r.status !== 0) { console.error('夹具生成失败', r.status, r.stderr); process.exit(1); }
// 夹具 3：较长的视频，用于取消/排队测试（源编码不重要，转码耗时即可）
r = await genFixture( ['-nostdin', '-v', 'error',
  '-f', 'lavfi', '-i', 'testsrc2=duration=25:size=1280x720:rate=20',
  '-f', 'lavfi', '-i', 'sine=frequency=330:duration=25',
  '-map', '0:v', '-map', '1:a', '-c:v', 'libx264', '-preset', 'ultrafast',
  '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', '-y',
  path.join(shareDir, '长片.mkv')]);
if (r.status !== 0) { console.error('夹具生成失败', r.status, r.stderr); process.exit(1); }

function startServer(extraEnv) {
  const port = 20000 + Math.floor(Math.random() * 5000);
  const dataDir = path.join(tmpRoot, `data-${port}`);
  const proc = spawn(process.execPath, [SERVER_ENTRY], {
    env: { ...process.env, PORT: String(port), NAS_DATA_DIR: dataDir, ...extraEnv },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let log = '';
  proc.stdout.on('data', d => { log += d; });
  proc.stderr.on('data', d => { log += d; });
  return { proc, port, base: `http://127.0.0.1:${port}`, getLog: () => log };
}

async function waitHealth(base, getLog) {
  for (let i = 0; i < 100; i++) {
    try {
      const res = await fetch(`${base}/api/health`);
      if (res.ok) return await res.json();
    } catch { /* 还没起来 */ }
    await sleep(200);
  }
  throw new Error('服务端启动超时\n' + getLog());
}

function makeReq(base) {
  return async (method, p, { token, cookie, body, headers = {} } = {}) => {
    const h = { ...headers };
    if (token) h.Authorization = `Bearer ${token}`;
    if (cookie) h.Cookie = cookie;
    let payload;
    if (body !== undefined) { h['Content-Type'] = 'application/json'; payload = JSON.stringify(body); }
    const res = await fetch(base + p, { method, headers: h, body: payload });
    const buf = Buffer.from(await res.arrayBuffer());
    const text = buf.toString('utf8');
    let json = null;
    try { json = JSON.parse(text); } catch { /* 非 JSON */ }
    return { status: res.status, json, text, buf, headers: res.headers };
  };
}

const srv = startServer({});
const req = makeReq(srv.base);
try {
  console.log(`FamilyNAS 转码测试（端口 ${srv.port}）`);
  const health = await waitHealth(srv.base, srv.getLog);
  check('health version 2.0.1 + ffmpeg 可用', health.version === '2.0.1' && health.ffmpeg === true,
    JSON.stringify(health));

  const setup = await req('POST', '/api/setup', { body: { username: 'admin', password: 'admin123', displayName: '管理员' } });
  const admin = setup.json.token;
  const adminCookie = (setup.headers.get('set-cookie') || '').split(';')[0];
  const shareRes = await req('POST', '/api/admin/shares', { token: admin, body: { name: '影音', path: shareDir } });
  const shareId = shareRes.json.id;
  check('添加共享', shareRes.status === 200 && !!shareId, shareRes.text);

  // 普通用户：一个无权限，一个只有查看
  await req('POST', '/api/admin/users', { token: admin, body: { username: 'noperm', password: 'noperm123', displayName: '无权限' } });
  const viewerRes = await req('POST', '/api/admin/users', { token: admin, body: { username: 'viewer', password: 'viewer123', displayName: '家人' } });
  await req('PUT', '/api/admin/permissions', {
    token: admin,
    body: { userId: viewerRes.json.id, shareId, view: true, download: true, upload: false, delete: false },
  });
  const noperm = (await req('POST', '/api/login', { body: { username: 'noperm', password: 'noperm123' } })).json.token;
  const viewer = (await req('POST', '/api/login', { body: { username: 'viewer', password: 'viewer123' } })).json.token;

  // ---- 探测与直放判定 ----
  const metaMkv = await req('GET', `/api/file/meta?shareId=${shareId}&path=${encodeURIComponent('电影.mkv')}`, { token: admin });
  check('meta MKV: codec=mpeg4', metaMkv.json.media?.videoCodec === 'mpeg4', metaMkv.text);
  check('meta MKV: 分辨率/时长', metaMkv.json.media?.width === 640 && metaMkv.json.media?.durationSec >= 5,
    JSON.stringify(metaMkv.json.media));
  check('meta MKV: 浏览器不可直放 + 中文原因',
    metaMkv.json.media?.directPlay?.web === false && !!metaMkv.json.media?.directPlay?.reason,
    JSON.stringify(metaMkv.json.media?.directPlay));
  check('meta MKV: 安卓可直放（ExoPlayer 支持 MKV/MPEG-4）',
    metaMkv.json.media?.directPlay?.android === true, JSON.stringify(metaMkv.json.media?.directPlay));
  const subs = metaMkv.json.media?.subtitles || [];
  check('meta 字幕: 外挂+内嵌各一', subs.some(s => s.source === 'external') && subs.some(s => s.source === 'embedded'),
    JSON.stringify(subs));
  check('meta transcode 可用', metaMkv.json.transcode?.available === true && metaMkv.json.transcode?.enabled === true,
    JSON.stringify(metaMkv.json.transcode));

  const metaMp4 = await req('GET', `/api/file/meta?shareId=${shareId}&path=${encodeURIComponent('直放.mp4')}`, { token: admin });
  check('meta MP4/H264: 浏览器可直放', metaMp4.json.media?.directPlay?.web === true,
    JSON.stringify(metaMp4.json.media?.directPlay));

  // ---- 权限 ----
  const noMeta = await req('GET', `/api/file/meta?shareId=${shareId}&path=${encodeURIComponent('电影.mkv')}`, { token: noperm });
  check('无权限用户 meta 403', noMeta.status === 403, `${noMeta.status}`);
  const noStart = await req('POST', '/api/transcode/start',
    { token: noperm, body: { shareId, path: '电影.mkv', quality: '480' } });
  check('无权限用户转码 403', noStart.status === 403, `${noStart.status}`);
  const extSub = subs.find(s => s.source === 'external');
  const noSub = await req('GET',
    `/api/subtitle?shareId=${shareId}&path=${encodeURIComponent('电影.mkv')}&sub=${encodeURIComponent(extSub.id)}`,
    { token: noperm });
  check('无权限用户字幕 403', noSub.status === 403, `${noSub.status}`);

  // ---- 转码全流程 ----
  const start = await req('POST', '/api/transcode/start',
    { token: viewer, body: { shareId, path: '电影.mkv', quality: '480' } });
  check('发起转码', start.status === 200 && !!start.json.jobId, start.text);
  const jobId = start.json.jobId;
  let status = start.json;
  for (let i = 0; i < 120 && status.status !== 'done' && status.status !== 'error'; i++) {
    await sleep(500);
    status = (await req('GET', `/api/transcode/status?jobId=${jobId}`, { token: viewer })).json;
  }
  check('转码完成', status.status === 'done', JSON.stringify(status));
  check('编码器已记录（QSV 或 libx264 回退）',
    ['h264_qsv', 'libx264'].includes(status.encoder), `encoder=${status.encoder}`);
  console.log(`    （本次实际编码器：${status.encoder}）`);
  check('playlistUrl 已就绪', !!status.playlistUrl, JSON.stringify(status));

  // HLS 鉴权：无令牌 401，带签名令牌 200
  const playlistPath = status.playlistUrl;
  const barePlaylist = playlistPath.split('?')[0];
  const noAuth = await req('GET', barePlaylist);
  check('HLS 播放列表无鉴权 401', noAuth.status === 401, `${noAuth.status}`);
  const withToken = await req('GET', playlistPath);
  check('HLS 播放列表签名令牌可访问', withToken.status === 200 && withToken.text.includes('#EXTM3U'),
    `${withToken.status}`);
  check('播放列表含 ENDLIST（VOD 完整）', withToken.text.includes('#EXT-X-ENDLIST'));
  const segLine = withToken.text.split('\n').map(s => s.trim()).find(s => s.startsWith('seg_'));
  check('分片 URL 已带签名令牌', !!segLine && segLine.includes('?t='), segLine || '无分片行');
  const segRes = await req('GET', `/api/hls/${jobId}/${segLine}`);
  check('分片带令牌可下载', segRes.status === 200 && segRes.buf.length > 1000,
    `${segRes.status} ${segRes.buf.length}B`);
  const segNoAuth = await req('GET', `/api/hls/${jobId}/${segLine.split('?')[0]}`);
  check('分片无鉴权 401', segNoAuth.status === 401, `${segNoAuth.status}`);
  const tampered = await req('GET', `/api/hls/${jobId}/${segLine.split('?')[0]}?t=AAAA.invalidsig`);
  check('分片伪造令牌 401', tampered.status === 401, `${tampered.status}`);
  const cookiePlaylist = await req('GET', barePlaylist, { cookie: adminCookie });
  check('HLS cookie 鉴权可访问', cookiePlaylist.status === 200, `${cookiePlaylist.status}`);
  const nopermPlaylist = await req('GET', barePlaylist, { token: noperm });
  check('无共享权限用户 HLS 403', nopermPlaylist.status === 403, `${nopermPlaylist.status}`);

  // 分片真实解码验证
  const segFile = path.join(tmpRoot, 'seg-check.ts');
  await fsp.writeFile(segFile, segRes.buf);
  const probeSeg = spawnSync('ffprobe', ['-v', 'error', '-show_entries', 'stream=codec_name,codec_type',
    '-of', 'csv=p=0', segFile], { encoding: 'utf8' });
  check('分片可解码且为 h264+aac',
    probeSeg.stdout.includes('h264') && probeSeg.stdout.includes('aac'), probeSeg.stdout);

  // 缓存命中
  const again = await req('POST', '/api/transcode/start',
    { token: viewer, body: { shareId, path: '电影.mkv', quality: '480' } });
  check('二次播放命中缓存', again.json.status === 'done' && again.json.cached === true,
    JSON.stringify(again.json));

  // ---- 字幕转换 ----
  const extVtt = await req('GET',
    `/api/subtitle?shareId=${shareId}&path=${encodeURIComponent('电影.mkv')}&sub=${encodeURIComponent(extSub.id)}`,
    { token: viewer });
  check('外挂字幕转 WebVTT', extVtt.status === 200 && extVtt.text.startsWith('WEBVTT')
    && extVtt.text.includes('外挂字幕你好'), `${extVtt.status} ${extVtt.text.slice(0, 80)}`);
  const embSub = subs.find(s => s.source === 'embedded');
  const embVtt = await req('GET',
    `/api/subtitle?shareId=${shareId}&path=${encodeURIComponent('电影.mkv')}&sub=${encodeURIComponent(embSub.id)}`,
    { token: viewer });
  check('内嵌字幕提取 WebVTT', embVtt.status === 200 && embVtt.text.startsWith('WEBVTT')
    && embVtt.text.includes('你好，家庭影院'), `${embVtt.status} ${embVtt.text.slice(0, 80)}`);

  // ---- 管理：设置/缓存/任务 ----
  const adminTc = await req('GET', '/api/admin/transcode', { token: admin });
  check('管理转码状态', adminTc.status === 200 && adminTc.json.ffmpeg.available === true
    && adminTc.json.cache.entries >= 1 && adminTc.json.cache.bytes > 0
    && adminTc.json.jobs.some(j => j.jobId === jobId), adminTc.text.slice(0, 300));
  const viewerTc = await req('GET', '/api/admin/transcode', { token: viewer });
  check('非管理员访问转码管理 403', viewerTc.status === 403, `${viewerTc.status}`);
  const putSettings = await req('PUT', '/api/admin/transcode/settings',
    { token: admin, body: { defaultQuality: '720', maxCacheMB: 5120 } });
  check('修改转码设置', putSettings.json.settings?.defaultQuality === '720'
    && putSettings.json.settings?.maxCacheMB === 5120, putSettings.text);

  // 关闭转码 -> 发起被拒
  await req('PUT', '/api/admin/transcode/settings', { token: admin, body: { enabled: false } });
  const disabledStart = await req('POST', '/api/transcode/start',
    { token: viewer, body: { shareId, path: '电影.mkv', quality: '720' } });
  check('关闭转码后发起 403 中文提示', disabledStart.status === 403
    && disabledStart.json.error.includes('关闭'), disabledStart.text);
  await req('PUT', '/api/admin/transcode/settings', { token: admin, body: { enabled: true } });

  // ---- 排队与取消 ----
  const longStart = await req('POST', '/api/transcode/start',
    { token: admin, body: { shareId, path: '长片.mkv', quality: '1080' } });
  const queuedStart = await req('POST', '/api/transcode/start',
    { token: admin, body: { shareId, path: '长片.mkv', quality: '720' } });
  check('并发上限 1：第二个任务排队或运行', ['queued', 'running'].includes(queuedStart.json.status),
    JSON.stringify(queuedStart.json));
  const cancelQueued = await req('POST', '/api/transcode/cancel',
    { token: admin, body: { jobId: queuedStart.json.jobId } });
  check('取消排队任务', cancelQueued.status === 200, cancelQueued.text);
  await sleep(300);
  const queuedStatus = (await req('GET', `/api/transcode/status?jobId=${queuedStart.json.jobId}`,
    { token: admin })).json;
  check('排队任务状态 cancelled', queuedStatus.status === 'cancelled', JSON.stringify(queuedStatus));
  const cancelRunning = await req('POST',
    `/api/admin/transcode/jobs/${longStart.json.jobId}/cancel`, { token: admin, body: {} });
  check('管理员取消运行任务', cancelRunning.status === 200, cancelRunning.text);
  let longStatus = null;
  for (let i = 0; i < 40; i++) {
    longStatus = (await req('GET', `/api/transcode/status?jobId=${longStart.json.jobId}`,
      { token: admin })).json;
    if (['cancelled', 'done', 'error'].includes(longStatus.status)) break;
    await sleep(500);
  }
  check('运行任务最终取消（或已先完成）', ['cancelled', 'done'].includes(longStatus.status),
    JSON.stringify(longStatus));

  // ---- 清理缓存 ----
  const clear = await req('POST', '/api/admin/transcode/cache/clear', { token: admin, body: {} });
  check('清理转码缓存', clear.status === 200 && clear.json.freedBytes > 0, clear.text);
  const afterClear = await req('GET', `/api/transcode/status?jobId=${jobId}`, { token: admin });
  check('清理后任务不存在 404', afterClear.status === 404, `${afterClear.status}`);
} finally {
  srv.proc.kill('SIGKILL');
}

// ---- ffmpeg 缺失降级 ----
const srv2 = startServer({ NAS_DISABLE_FFMPEG: '1' });
const req2 = makeReq(srv2.base);
try {
  const health2 = await waitHealth(srv2.base, srv2.getLog);
  check('无 ffmpeg: health.ffmpeg=false', health2.ffmpeg === false, JSON.stringify(health2));
  const setup2 = await req2('POST', '/api/setup', { body: { username: 'admin', password: 'admin123', displayName: '管理员' } });
  const admin2 = setup2.json.token;
  const share2 = await req2('POST', '/api/admin/shares', { token: admin2, body: { name: '影音', path: shareDir } });
  const meta2 = await req2('GET',
    `/api/file/meta?shareId=${share2.json.id}&path=${encodeURIComponent('电影.mkv')}`, { token: admin2 });
  check('无 ffmpeg: meta 仍返回 + transcode.available=false',
    meta2.status === 200 && meta2.json.transcode?.available === false, meta2.text.slice(0, 200));
  check('无 ffmpeg: 外挂字幕仍列出',
    (meta2.json.media?.subtitles || []).some(s => s.source === 'external'),
    JSON.stringify(meta2.json.media?.subtitles));
  const start2 = await req2('POST', '/api/transcode/start',
    { token: admin2, body: { shareId: share2.json.id, path: '电影.mkv', quality: '480' } });
  check('无 ffmpeg: 转码 503 中文提示', start2.status === 503
    && start2.json.error.includes('ffmpeg'), start2.text);
  const direct2 = await req2('GET',
    `/api/file/content?shareId=${share2.json.id}&path=${encodeURIComponent('直放.mp4')}`,
    { token: admin2, headers: { Range: 'bytes=0-99' } });
  check('无 ffmpeg: 直放 Range 仍可用', direct2.status === 206 && direct2.buf.length === 100,
    `${direct2.status}`);
} finally {
  srv2.proc.kill('SIGKILL');
}

await fsp.rm(tmpRoot, { recursive: true, force: true }).catch(() => {});
console.log(`\n转码测试结果：${passed} 通过 / ${failed} 失败`);
if (failures.length) console.log('失败项：', failures.join('；'));
process.exit(failed ? 1 : 0);
