# FamilyNAS API 契约 v1

Base: `http://<host>:8787/api`，JSON。错误格式 `{ "error": "中文提示", "code": "SOME_CODE" }`。

## 鉴权
- 登录/初始化返回 `{ token, user: {id, username, displayName, isAdmin} }`，同时 Set-Cookie `nas_session`（HttpOnly, SameSite=Lax）。
- 普通 API：`Authorization: Bearer <token>`。
- `GET /api/file/content` 与 `GET /api/file/thumb` 额外接受 cookie（供网页 img/video 标签使用）；安卓端用 Bearer header（含 video_player 的 httpHeaders）。
- 所有写操作（POST/PUT/PATCH/DELETE）只接受 Bearer header，防 CSRF。

## 公开
- `GET /api/health` → `{ok:true, name:"FamilyNAS", version, setupRequired:bool}`
- `POST /api/setup` `{username,password,displayName}` 仅当无任何用户时可用，且默认只允许服务器本机（loopback）调用，防局域网抢先创建；`NAS_ALLOW_REMOTE_SETUP=1` 可放开。创建管理员并返回 token；否则 403。
- `POST /api/login` `{username,password}` → token+user。限流：同 IP+用户名连续失败锁定。
- `POST /api/logout`（Bearer）注销当前会话。
- `GET /api/me`（Bearer）→ user。

## 文件（需登录）
权限模型：每用户每共享四个布尔 `view/download/upload/delete`。无显式记录 = 无权访问（安全默认）；管理员在后台勾选，建议家人只给 view+download。管理员默认全权限。
分类 category: `video|image|audio|document|other`。
fileObj: `{shareId, shareName, path, name, size, mtime(ISO), category, ext, favorite}`，path 为共享内相对路径，用 `/` 分隔，根为 `""`。

- `GET /api/shares` → `[{id,name,permissions:{view,download,upload,delete},fileCount,totalSize}]`（仅 view 权限的）
- `GET /api/browse?shareId=&path=&sort=name|size|mtime&order=asc|desc` → `{share:{id,name,permissions}, path, entries:[{name,path,isDir,size,mtime,category,ext,favorite}]}` 目录在前。
- `GET /api/category/:cat?page=1&pageSize=60&sort=mtime|name|size` cat ∈ `video|image|audio|document|recent|favorite` → `{items:[fileObj], total, page, pageSize}`。recent=按 mtime 倒序全部文件；favorite=当前用户收藏。
- `GET /api/search?q=&type=video|image|audio|document|other&minSize=&maxSize=&from=ISO&to=ISO&page=&pageSize=` → 同上。q 匹配文件名与路径（子串，不区分大小写）。
- `GET /api/file/meta?shareId=&path=` → fileObj + `{permissions}`。
- `GET /api/file/content?shareId=&path=&download=1` 文件流，支持 `Range`（206）。预览需 view，download=1 需 download 权限。Content-Disposition: inline / attachment（文件名 UTF-8 编码）。
- `GET /api/file/thumb?shareId=&path=&w=320` 图片/视频缩略图 JPEG（有缓存）；无法生成时 404，客户端用图标兜底。
- `POST /api/upload?shareId=&path=<目录相对路径>&name=<文件名>` 原始 body 上传（非 multipart），需 upload 权限。文件名清洗、重名自动加后缀、大小上限可配置（默认 4GB）。返回 fileObj。
- `POST /api/file/delete` `{shareId,path}` 需 delete 权限，移入回收站。返回 `{ok:true, trashId}`。
- `GET /api/trash` → `[{id,shareId,shareName,originalPath,name,size,deletedAt,deletedBy}]`（管理员看全部，普通用户看自己删的）。
- `POST /api/trash/restore` `{id}` 恢复到原位置（重名加后缀）。
- `POST /api/trash/purge` `{id}` 仅管理员，永久删除。
- `POST /api/favorite` `{shareId,path,favorite:bool}`。

## 管理（需管理员）
- `GET /api/admin/shares` → 全部共享（含真实 path、fileCount、totalSize、lastScanAt）
- `POST /api/admin/shares` `{name,path}` 校验路径存在且为目录，添加后自动扫描建索引。
- `DELETE /api/admin/shares/:id` 移除共享（不删真实文件）。
- `POST /api/admin/shares/:id/rescan` 重新扫描。
- `GET /api/admin/users` → `[{id,username,displayName,isAdmin,disabled,createdAt,lastLoginAt}]`
- `POST /api/admin/users` `{username,password,displayName,isAdmin?}`
- `PATCH /api/admin/users/:id` `{displayName?,disabled?,password?,isAdmin?}`（不能禁用/降级自己）
- `DELETE /api/admin/users/:id`（不能删自己）
- `GET /api/admin/permissions` → `[{userId,shareId,view,download,upload,delete}]`
- `PUT /api/admin/permissions` `{userId,shareId,view,download,upload,delete}`
- `GET /api/admin/stats` → `{shares,users,files,totalSize,trashCount,trashSize,uptimeSec,lanUrls:[...],port,version,dataDir}`
- `GET /api/admin/sessions` → `[{id,userId,username,createdAt,expiresAt,ip,userAgent,current}]`
- `DELETE /api/admin/sessions/:id` 吊销会话。
- `GET /api/admin/logs?page=&pageSize=` → `{items:[{id,time,userId,username,action,detail,ip}], total}`

## 安全要求
- 所有 path 参数必须解析后位于共享根目录内；拒绝 `..`、绝对路径、盘符；对真实路径做 realpath 校验，符号链接/junction 指向共享外一律拒绝。
- 每个文件端点校验登录 + 该用户对该共享的对应权限；分类/搜索/最近/收藏只返回有 view 权限共享内的文件。
- 密码 scrypt 哈希；会话 token 随机 32 字节，服务端只存 SHA-256 哈希，30 天过期，可吊销。
- 上传文件名清洗（去路径分隔符与非法字符），禁止覆盖已有文件（自动改名）。

## v2 转码（2.0.0 新增）

需要服务器装有 ffmpeg（发布包 `tools/` 自带；源码版自动探测 `server/tools/`、PATH，`FFMPEG_PATH`/`NAS_FFMPEG_DIR` 可指定，`NAS_DISABLE_FFMPEG=1` 可禁用）。无 ffmpeg 时直放照常，转码端点返回 503 中文提示。

- `GET /api/health` 新增 `ffmpeg:bool`。
- `GET /api/file/meta` 对视频新增：
  - `media: {container, videoCodec, width, height, durationSec, audioCodecs:[], directPlay:{web,android,reason}, subtitles:[{id:'ext:0'|'emb:<流序号>',label,lang,source:'external'|'embedded'}]}`
    探测结果缓存进 DB；外挂字幕为同目录同主名（可带语言后缀）的 .srt/.ass/.ssa/.vtt。
  - `transcode: {available, enabled, hwAccel, defaultQuality:'1080'|'720'|'480', qualities:['1080','720','480']}`
- `POST /api/transcode/start` `{shareId,path,quality}`（Bearer，需 view 权限）→
  `{jobId,status:'queued'|'running'|'done'|'error'|'cancelled',quality,encoder:'h264_qsv'|'libx264'|null,cached,progress:0-100|null,playlistUrl,error}`。
  HLS event 播放列表，转码进行中即可开始播放；`playlistUrl` 带 6 小时签名令牌。相同文件+清晰度命中缓存直接 `done/cached:true`。并发默认 1（`NAS_TRANSCODE_CONCURRENT` 可调），QSV 硬件编码失败自动回退 libx264。
- `GET /api/transcode/status?jobId=` 同上形状（需对该共享有 view 权限）。
- `POST /api/transcode/cancel` `{jobId}` 取消自己发起的任务（管理员可取消任意）。
- `GET /api/hls/:jobId/index.m3u8` 与 `GET /api/hls/:jobId/seg_NNNNN.ts`：Bearer / cookie / `?t=` 签名令牌任一鉴权，最终校验共享 view 权限；播放列表内分片 URL 由服务端重写带令牌。
- `GET /api/subtitle?shareId=&path=&sub=<id>` → WebVTT（cookie 或 Bearer，需 view 权限）。外挂/内嵌文本字幕经 ffmpeg 转换并缓存；图片字幕（PGS 等）返回 400 中文提示。
- 管理：
  - `GET /api/admin/transcode` → `{ffmpeg:{available,version,path}, settings:{enabled,hwAccel,defaultQuality,maxCacheMB}, cache:{bytes,entries}, jobs:[{jobId,name,quality,status,progress,encoder,startedAt,finishedAt,error}]}`
  - `PUT /api/admin/transcode/settings` `{enabled?,hwAccel?,defaultQuality?,maxCacheMB?}`（maxCacheMB 100–102400，默认 10240；超限按最旧淘汰已完成缓存）
  - `POST /api/admin/transcode/cache/clear` → `{ok,freedBytes}`（不动正在转的任务）
  - `POST /api/admin/transcode/jobs/:jobId/cancel`

转码缓存位于数据目录 `transcode/<jobId>/`（jobId 为 HMAC 派生，不可猜；源文件变化自动失效）。ffmpeg 一律参数数组调用，无 shell 拼接。
