# FamilyNAS 服务端（开发说明）

零运行时依赖，仅 Node >= 22.5 内置模块（`node:http` / `node:sqlite` / `node:crypto`）。
接口契约见 `../docs/API.md`。

## 运行

```bash
node src/index.js          # 或 npm start
```

环境变量：

| 变量 | 默认 | 说明 |
|---|---|---|
| `PORT` | `8787` | 监听端口，绑定 0.0.0.0，启动时打印局域网地址 |
| `NAS_DATA_DIR` | `server/data/` | 数据目录（nas.db / thumbs / trash），首次运行自动创建 |
| `NAS_MAX_UPLOAD_MB` | `4096` | 单文件上传上限（MB） |
| `FFMPEG_PATH` / `NAS_FFMPEG_DIR` | `server/tools/` 或 PATH | ffmpeg 位置（转码/探测/缩略图）；找不到时降级为直放，图片用原图预览、视频无封面 |

## 测试

```bash
node test/smoke.mjs        # 端到端冒烟测试，临时端口+临时目录，跑完自动清理
node test/transcode.mjs    # 转码专项测试（无 ffmpeg 时自动测降级路径）
```

## 说明

- 网页 UI 构建产物放在 `server/public/`（在 `web/` 执行 `npm run build` 生成）；缺失时服务端返回中文占位页，API 不受影响。
- 隐藏规则：点文件（`.xxx`）与系统目录（`$RECYCLE.BIN`、`System Volume Information` 等）不索引、浏览不显示；其余文件全部索引。
- 权限默认：用户对某共享无显式权限记录时无权访问，管理员在后台勾选后才可访问；管理员全权限。写操作只接受 Bearer，`content`/`thumb` 额外接受 cookie。
- 共享目录用 `fs.watch` 递归监听（2 秒防抖后重扫），监听失败不影响使用，可在管理页手动重新扫描。
- 删除 = 移入 `data/trash/`（跨盘自动复制+删除）；恢复重名自动加后缀；彻底删除仅管理员。
