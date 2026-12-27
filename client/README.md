# FamilyNAS 安卓客户端（Flutter）

包名 `com.kai.familynas`，应用名 FamilyNAS。仓库已包含完整的 `android/`
工程脚手架，克隆后可直接构建，不需要再 `flutter create`。

## 构建（在装有 Flutter 的电脑上）

```powershell
cd client
flutter pub get
flutter build apk --release
# 只打 arm64（体积更小，绝大多数手机适用）：
flutter build apk --release --target-platform android-arm64
```

产物：`build\app\outputs\flutter-apk\app-release.apk`（release 用 debug 签名，
可直接安装到手机；正式分发需另配签名，keystore 不要提交到 git）。

若构建报 minSdk 相关错误（mobile_scanner / just_audio 等插件要求），
把 `android\app\build.gradle.kts` 里的
`minSdk = flutter.minSdkVersion` 改为 `minSdk = 24` 再构建。

## 功能

- 服务器：手动输入（自动补 http:// 与默认端口 8787）、扫码添加、已保存列表、
  健康检查、未初始化提示
- 登录：token 按服务器保存，重启自动登录（/api/me 验证），401 自动回登录页
- 首页：视频/图片/音频/文档/最近添加/收藏 + 共享文件夹
- 浏览：面包屑、网格/列表、排序、下拉刷新、缩略图、上传（多选）、
  收藏、下载、删除（进回收站，均按权限显示）
- 分类/搜索：分页加载、类型筛选
- 预览：图片缩放+左右滑、视频播放+全屏、音频播放列表、
  txt/md 内览、PDF 等下载后用系统应用打开
- 下载：流式写文件带进度，保存到应用外部目录 FamilyNAS/ 下，完成后可打开
- 回收站：恢复；永久删除仅管理员可见
- 管理后台不在 App 内，请用网页端

## 依赖说明

http / shared_preferences / video_player（httpHeaders 带 Bearer）/
just_audio（AudioSource.uri 支持 headers，做音频播放列表）/
path_provider / open_filex / file_picker / mobile_scanner（扫码）。
图片缩略图与原图用 Image.network + headers，未引入 cached_network_image 以减少依赖。
