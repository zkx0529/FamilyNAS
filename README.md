<div align="center">

<img src="client/android/app/src/main/res/mipmap-xxxhdpi/ic_launcher.png" width="96" alt="FamilyNAS logo">

# FamilyNAS 家庭微型 NAS

**把一台 Windows 电脑变成家庭文件中心，浏览器 / 安卓 App 随时访问家里的照片、视频、音乐和文档。**

[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
[![Platform](https://img.shields.io/badge/Platform-Windows%20%7C%20Android-lightgrey.svg)](#下载)
[![Version](https://img.shields.io/badge/Version-v2.0.1-green.svg)](https://github.com/zkx0529/FamilyNAS/releases)
[![Node.js](https://img.shields.io/badge/Node.js-server-339933.svg?logo=node.js&logoColor=white)](#项目结构)
[![Flutter](https://img.shields.io/badge/Flutter-Android%20App-02569B.svg?logo=flutter&logoColor=white)](client/README.md)

[下载](#下载) · [快速开始](#快速开始服务器电脑) · [功能一览](#功能一览) · [安全须知](#安全须知请认真看) · [视频转码](#视频转码v2-新增) · [更新日志](#更新日志)

### 📖 [功能详解（带界面截图）→](docs/FEATURES.md)

**每个功能具体怎么用、界面长什么样，点上面看图文详解。**

<a href="docs/FEATURES.md"><img src="docs/images/home.png" width="720" alt="FamilyNAS 首页界面，点击查看功能详解"></a>

</div>

> [!WARNING]
> **只在家里局域网使用。不要在路由器上做端口映射把 8787 端口暴露到公网**——这是家庭工具，没有为公网攻击做防护。想在外面访问，用 Tailscale 之类的组网工具连回家里的网络，再用局域网地址打开。

家人用浏览器或安卓 App 登录后，就能看电脑里共享出来的照片、视频、音乐和文档，也能搜索、下载、上传。删除的文件先进回收站，不会直接消失。

## 下载

服务端发布包和安卓 APK 都在 **[GitHub Releases](https://github.com/zkx0529/FamilyNAS/releases/latest)** 里下载，不在仓库源码中：

| 文件 | 用途 |
| --- | --- |
| `FamilyNAS-server-v2.0.1.zip` | 服务端发布包（自带运行环境，解压双击 `start.bat` 即可） |
| `FamilyNAS-v2.0.1-arm64.apk` | 安卓 App，适用于绝大多数安卓手机 |
| `FamilyNAS-v2.0.1.apk` | 安卓 App 通用包 |

## 功能一览

> 📖 每个功能具体怎么用、界面长什么样，见 **[功能详解（带截图）](docs/FEATURES.md)**。

| 功能 | 说明 |
| --- | --- |
| 分类浏览 | 首页大按钮：视频 / 图片 / 音频 / 文档 / 最近添加 / 收藏，下面是共享文件夹 |
| 搜索 | 按文件名找文件 |
| 预览播放 | 图片、视频、音频在线预览；PDF、TXT、Markdown 可直接预览 |
| 视频转码 | 播不了的格式（MKV、HEVC、RMVB 等）自动转码边转边播（HLS），可切换原画 / 1080p / 720p / 480p |
| 字幕 | 外挂字幕（.srt/.ass）和内嵌文本字幕可在播放器里选择 |
| 上传 / 下载 | 家人可按权限上传、下载文件 |
| 回收站 | 删除的文件先进回收站，管理员确认后才能彻底删除 |
| 账号权限 | 每位家人一个账号；新用户默认无权访问任何共享，查看 / 下载 / 上传 / 删除按需单独授权 |
| 安卓 App | 输入服务器地址或扫管理页二维码连接，地址会记住 |
| 二维码连接 | 管理页有二维码，手机扫码就能打开网页端 |

## 快速开始（服务器电脑）

1. 从 [Releases](https://github.com/zkx0529/FamilyNAS/releases/latest) 下载服务端 zip 并解压（或打开项目里的 `server` 文件夹），双击 **`start.bat`**。
   - 发布包自带运行环境，不需要另外安装软件。
   - 如果用的是项目源码版且电脑没装 Node.js，请先到 nodejs.org 安装 LTS 版。
2. 黑色窗口会显示访问地址，例如 `http://192.168.1.100:8787`。**这个窗口不要关**，关了服务就停了（最小化即可）。
3. 第一次启动时，在**这台电脑的浏览器**打开 `http://localhost:8787`，创建管理员账号。
   - 出于安全，首次创建管理员只能在服务器本机完成，手机上打不开初始化页是正常的。
4. 登录后进入「管理」页：
   - **共享文件夹**：填电脑上要共享的文件夹路径（例如 `D:\家庭照片`），添加后会自动扫描建索引。
   - **用户**：给每位家人建一个账号。
   - **权限**：为每个用户勾选能访问的共享。**新用户默认无权访问任何共享**，建议家人只给「查看 + 下载」，上传、删除按需单独给。

## 家人怎么访问

- **浏览器**：手机/电脑连家里 Wi-Fi，打开 `http://<服务器IP>:8787` 登录即可。管理页有二维码，手机扫码就能打开。
- **安卓 App**：从 [Releases](https://github.com/zkx0529/FamilyNAS/releases/latest) 下载 APK 安装，首次输入服务器地址（例如 `192.168.1.100:8787`）或扫管理页二维码，然后登录。地址会记住，下次直接进。

登录后首页有大按钮：**视频 / 图片 / 音频 / 文档 / 最近添加 / 收藏**，下面是共享文件夹。也可以用搜索按文件名找文件。

## Windows 防火墙（重要）

第一次启动时，Windows 可能弹出「是否允许此应用通过防火墙」，请勾选**专用网络**并点「允许访问」。如果当时点了取消，手机会连不上，按下面补：

1. 打开「Windows 安全中心 → 防火墙和网络保护 → 允许应用通过防火墙」；
2. 找到 Node.js（或发布包里的 node.exe），勾选「专用」；
3. 或者以管理员身份运行 PowerShell 执行：

   ```powershell
   New-NetFirewallRule -DisplayName "FamilyNAS" -Direction Inbound -Protocol TCP -LocalPort 8787 -Action Allow -Profile Private
   ```

只允许**专用网络**即可，不要勾选公用网络。

## 安全须知（请认真看）

- **只在家里局域网使用。不要在路由器上做端口映射把 8787 端口暴露到公网**——这是家庭工具，没有为公网攻击做防护。
- 想在外面访问，用 Tailscale 之类的组网工具连回家里的网络，再用局域网地址打开，不要直接暴露端口。
- 只有管理员在后台添加过的文件夹才能被访问，家人看不到电脑上的其他文件。
- 密码加密存储；登录失败多次会暂时锁定；管理员可以在「管理 → 会话」里把某台设备踢下线。
- 删除的文件进回收站（在服务器数据目录里），管理员确认后才能彻底删除。

## 数据在哪、怎么备份/停止

- 账号、权限、索引、回收站都在 `server\data\` 文件夹（发布包里是解压目录下的 `data\`）。
- 备份：停掉服务后，把整个 `data` 文件夹复制一份即可。共享的原始文件还在它们原来的位置，不会被移动。
- 停止服务：关掉 `start.bat` 的黑色窗口，或在窗口里按 `Ctrl + C`。
- 换端口：启动前设置环境变量 `PORT`（例如 `set PORT=9000` 再运行 start.bat），地址随之变化。

## 视频转码（v2 新增）

浏览器/手机播不了的视频（MKV、HEVC、RMVB 等）会自动转码成可播放版本，不用再下载到本地：

- **自动判断**：打开视频时服务器先探测编码，能直放的直接原画播放，播不了的自动开始转码，边转边播（HLS），可以拖动进度。
- **清晰度切换**：播放器里可手动选 原画（直放）/ 1080p / 720p / 480p。转好的版本会缓存，下次打开同一清晰度直接播放，不重复转。
- **字幕**：与视频同目录的外挂字幕（.srt/.ass，如 `电影.zh.srt`）和内嵌文本字幕都可在播放器里选择。
- **硬件加速**：优先用 Intel QuickSync（QSV）显卡编码，CPU 占用很低；不支持时自动改用 CPU 软件编码（占用明显更高）。播放器和后台都会标明当前是硬件加速还是软件编码。
- **管理后台「转码」区**：可开关转码/硬件加速、设默认清晰度、设缓存上限（默认 10 GB，超限自动淘汰最旧的）、一键清理缓存、查看/取消转码任务。同时只转 1 个，避免把电脑拖慢。
- **ffmpeg 从哪来**：发布包 `tools/` 文件夹自带 ffmpeg，解压即用，不用另外安装。用源码版时服务器会自动找 `server/tools/`、系统 PATH，也可用环境变量 `FFMPEG_PATH` 指定。找不到 ffmpeg 时不影响其他功能：视频只能直放（MP4 最稳），图片缩略图显示原图，视频没有封面。
- 图片缩略图和视频封面也由 ffmpeg 生成并缓存。

## 项目结构

```
FamilyNAS/
├── server/     服务端（Node.js，零依赖）；网页构建产物生成到 server/public/（不进 git）
├── web/        网页端源码（React + Vite）
├── client/     安卓 App 源码（Flutter，com.kai.familynas）
├── docs/       API 契约文档
└── releases/   本地发布包目录（不进 git，发布走 GitHub Releases）
```

开发命令：

```bash
# 先构建网页（产物进 server/public/）
cd web && npm install && npm run build

# 再启动服务端
cd server && node src/index.js

# 测试
node server/test/smoke.mjs
node server/test/transcode.mjs
```

安卓构建见 [client/README.md](client/README.md)，接口契约见 [docs/API.md](docs/API.md)。发布包/APK 不进 git 仓库，走 [GitHub Releases](https://github.com/zkx0529/FamilyNAS/releases)；账号数据、缓存、密钥同样不进仓库（见根目录 `.gitignore`）。

## 已知限制 / 后续计划

- 转码进行中拖到还没转到的位置需要等一会儿；转完缓存后可任意拖动。HDR 视频转码后颜色可能偏灰（未做色调映射）。
- 图片字幕（蓝光 PGS 等）暂不支持在线显示，文本字幕（SRT/ASS/内嵌）可以。
- Office 文档（Word/Excel/PPT）暂不支持在线预览，可下载打开；PDF、TXT、Markdown 可直接预览。

### 路线图

1. ~~v2 视频转码~~（2.0.0 已完成：自动探测、QSV 硬件编码、HLS 边转边播、清晰度切换、字幕、转码缓存管理）。
2. 下一步：手机照片自动备份；之后再考虑带有效期的分享链接、文档全文搜索、远程访问（Tailscale）。

## 更新日志

- **2.0.1**（2026-12-27）：清理界面与文档中的个人化示例（用户名、局域网地址、本地工具路径改为通用示例），补充 GitHub 发布前的忽略规则，优化 README 展示；功能不变。

- **2.0.0**（2026-12-26）：视频转码——ffprobe 探测与直放判定、HLS 转码（QSV 优先、失败回退软件编码）、原画/1080p/720p/480p 切换、外挂+内嵌字幕、转码缓存与后台管理、视频封面/图片缩略图；发布包自带 ffmpeg。网页端与安卓 App 同步更新。
- **1.0.0**（2026-12-26）：首版——共享文件夹、账号权限、分类浏览、搜索、媒体预览、上传、回收站、安卓 App。

## 许可证

本项目采用 [MIT 许可证](LICENSE)。发布包中附带的 FFmpeg 遵循其自身的许可证（见发布包内 LICENSE-ffmpeg.txt）。
