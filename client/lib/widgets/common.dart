import 'dart:io';

import 'package:flutter/material.dart';
import 'package:open_filex/open_filex.dart';
import 'package:path_provider/path_provider.dart';

import '../api.dart';
import '../format.dart';
import '../models.dart';

void showSnack(BuildContext context, String message, {SnackBarAction? action}) {
  ScaffoldMessenger.of(context).showSnackBar(
    SnackBar(content: Text(message), action: action),
  );
}

void showError(BuildContext context, Object e) {
  final msg = e is ApiException ? e.message : '操作失败，请稍后重试';
  showSnack(context, msg);
}

Future<bool> confirmDialog(
  BuildContext context, {
  required String title,
  required String content,
  String confirmText = '确定',
  bool destructive = false,
}) async {
  final r = await showDialog<bool>(
    context: context,
    builder: (ctx) => AlertDialog(
      title: Text(title),
      content: Text(content),
      actions: [
        TextButton(
            onPressed: () => Navigator.pop(ctx, false),
            child: const Text('取消')),
        FilledButton(
          style: destructive
              ? FilledButton.styleFrom(
                  backgroundColor: Theme.of(ctx).colorScheme.error)
              : null,
          onPressed: () => Navigator.pop(ctx, true),
          child: Text(confirmText),
        ),
      ],
    ),
  );
  return r ?? false;
}

class EmptyState extends StatelessWidget {
  final IconData icon;
  final String text;
  const EmptyState({super.key, required this.icon, required this.text});

  @override
  Widget build(BuildContext context) {
    return Center(
      child: Padding(
        padding: const EdgeInsets.all(32),
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            Icon(icon,
                size: 64, color: Theme.of(context).colorScheme.outline),
            const SizedBox(height: 16),
            Text(text,
                style: Theme.of(context).textTheme.bodyLarge?.copyWith(
                    color: Theme.of(context).colorScheme.onSurfaceVariant)),
          ],
        ),
      ),
    );
  }
}

class ErrorRetry extends StatelessWidget {
  final String message;
  final VoidCallback onRetry;
  const ErrorRetry({super.key, required this.message, required this.onRetry});

  @override
  Widget build(BuildContext context) {
    return Center(
      child: Padding(
        padding: const EdgeInsets.all(32),
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            Icon(Icons.cloud_off,
                size: 64, color: Theme.of(context).colorScheme.outline),
            const SizedBox(height: 16),
            Text(message, textAlign: TextAlign.center),
            const SizedBox(height: 16),
            FilledButton.icon(
              onPressed: onRetry,
              icon: const Icon(Icons.refresh),
              label: const Text('重试'),
            ),
          ],
        ),
      ),
    );
  }
}

IconData fileIcon(FileEntry f) {
  if (f.isDir) return Icons.folder;
  switch (f.category) {
    case 'video':
      return Icons.movie_outlined;
    case 'image':
      return Icons.image_outlined;
    case 'audio':
      return Icons.music_note_outlined;
    case 'document':
      if (f.extLower == 'pdf') return Icons.picture_as_pdf_outlined;
      return Icons.description_outlined;
    default:
      if (const {'zip', 'rar', '7z', 'tar', 'gz'}.contains(f.extLower)) {
        return Icons.folder_zip_outlined;
      }
      return Icons.insert_drive_file_outlined;
  }
}

Color fileIconColor(BuildContext context, FileEntry f) {
  final scheme = Theme.of(context).colorScheme;
  if (f.isDir) return const Color(0xFFF2B544);
  switch (f.category) {
    case 'video':
      return scheme.primary;
    case 'image':
      return const Color(0xFF2E9E6B);
    case 'audio':
      return const Color(0xFF8E5BC0);
    case 'document':
      return f.extLower == 'pdf'
          ? const Color(0xFFD64545)
          : scheme.secondary;
    default:
      return scheme.outline;
  }
}

/// 缩略图：图片/视频走 /api/file/thumb（带 Authorization），失败回退图标。
class FileThumb extends StatelessWidget {
  final ApiClient api;
  final FileEntry file;
  final double size;
  final bool fill;
  const FileThumb({
    super.key,
    required this.api,
    required this.file,
    this.size = 48,
    this.fill = false,
  });

  @override
  Widget build(BuildContext context) {
    final iconBox = Container(
      width: fill ? double.infinity : size,
      height: fill ? double.infinity : size,
      decoration: BoxDecoration(
        color: Theme.of(context).colorScheme.surfaceContainerHighest,
        borderRadius: BorderRadius.circular(fill ? 0 : 8),
      ),
      child: Icon(fileIcon(file),
          size: fill ? 48 : size * 0.6, color: fileIconColor(context, file)),
    );
    final canThumb = !file.isDir &&
        (file.category == 'image' || file.category == 'video');
    if (!canThumb) return iconBox;
    return ClipRRect(
      borderRadius: BorderRadius.circular(fill ? 0 : 8),
      child: Image.network(
        api.thumbUri(file.shareIdRaw, file.path).toString(),
        headers: api.authHeaders,
        width: fill ? double.infinity : size,
        height: fill ? double.infinity : size,
        fit: BoxFit.cover,
        errorBuilder: (_, __, ___) => iconBox,
        loadingBuilder: (_, child, progress) =>
            progress == null ? child : iconBox,
      ),
    );
  }
}

String fileSubtitle(FileEntry f, {bool showShare = false}) {
  final parts = <String>[];
  if (showShare && f.shareName.isNotEmpty) parts.add(f.shareName);
  if (!f.isDir) parts.add(formatSize(f.size));
  final d = formatDate(f.mtime);
  if (d.isNotEmpty) parts.add(d);
  return parts.join(' · ');
}

/// 列表行
class FileListTile extends StatelessWidget {
  final ApiClient api;
  final FileEntry file;
  final bool showShare;
  final VoidCallback? onTap;
  final VoidCallback? onLongPress;
  final Widget? trailing;
  const FileListTile({
    super.key,
    required this.api,
    required this.file,
    this.showShare = false,
    this.onTap,
    this.onLongPress,
    this.trailing,
  });

  @override
  Widget build(BuildContext context) {
    return ListTile(
      leading: FileThumb(api: api, file: file),
      title: Text(file.name, maxLines: 2, overflow: TextOverflow.ellipsis),
      subtitle: Text(fileSubtitle(file, showShare: showShare)),
      trailing: trailing ??
          (file.favorite
              ? const Icon(Icons.star, color: Color(0xFFF2B544), size: 20)
              : null),
      onTap: onTap,
      onLongPress: onLongPress,
    );
  }
}

/// 网格格子
class FileGridTile extends StatelessWidget {
  final ApiClient api;
  final FileEntry file;
  final VoidCallback? onTap;
  final VoidCallback? onLongPress;
  const FileGridTile({
    super.key,
    required this.api,
    required this.file,
    this.onTap,
    this.onLongPress,
  });

  @override
  Widget build(BuildContext context) {
    return InkWell(
      onTap: onTap,
      onLongPress: onLongPress,
      borderRadius: BorderRadius.circular(12),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Expanded(
            child: ClipRRect(
              borderRadius: BorderRadius.circular(12),
              child: Stack(
                fit: StackFit.expand,
                children: [
                  FileThumb(api: api, file: file, fill: true),
                  if (file.category == 'video' && !file.isDir)
                    const Center(
                      child: Icon(Icons.play_circle_fill,
                          color: Colors.white70, size: 36),
                    ),
                  if (file.favorite)
                    const Positioned(
                      top: 4,
                      right: 4,
                      child:
                          Icon(Icons.star, color: Color(0xFFF2B544), size: 20),
                    ),
                ],
              ),
            ),
          ),
          const SizedBox(height: 6),
          Text(file.name,
              maxLines: 2,
              overflow: TextOverflow.ellipsis,
              style: Theme.of(context).textTheme.bodySmall),
          if (!file.isDir)
            Text(formatSize(file.size),
                style: Theme.of(context).textTheme.bodySmall?.copyWith(
                    color: Theme.of(context).colorScheme.onSurfaceVariant)),
        ],
      ),
    );
  }
}

// ---------- 下载 ----------

String _safeFileName(String name) =>
    name.replaceAll(RegExp(r'[\\/:*?"<>|]'), '_');

Future<File> _downloadDest(String name) async {
  Directory? base;
  try {
    base = await getExternalStorageDirectory();
  } catch (_) {
    base = null;
  }
  base ??= await getApplicationDocumentsDirectory();
  final dir = Directory('${base.path}/FamilyNAS');
  await dir.create(recursive: true);
  var dest = File('${dir.path}/${_safeFileName(name)}');
  if (await dest.exists()) {
    final dot = name.lastIndexOf('.');
    final stem = dot > 0 ? name.substring(0, dot) : name;
    final ext = dot > 0 ? name.substring(dot) : '';
    var i = 1;
    while (await dest.exists()) {
      dest = File('${dir.path}/${_safeFileName(stem)} ($i)$ext');
      i++;
    }
  }
  return dest;
}

/// 带进度弹窗下载，完成后 Snackbar 提供「打开」。返回保存的文件（失败为 null）。
Future<File?> downloadWithProgress(
    BuildContext context, ApiClient api, FileEntry file) async {
  final progress = ValueNotifier<double?>(null);
  final detail = ValueNotifier<String>('准备下载…');
  var dialogOpen = true;
  showDialog<void>(
    context: context,
    barrierDismissible: false,
    builder: (ctx) => AlertDialog(
      title: const Text('正在下载'),
      content: Column(
        mainAxisSize: MainAxisSize.min,
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Text(file.name, maxLines: 2, overflow: TextOverflow.ellipsis),
          const SizedBox(height: 16),
          ValueListenableBuilder<double?>(
            valueListenable: progress,
            builder: (_, v, __) => LinearProgressIndicator(value: v),
          ),
          const SizedBox(height: 8),
          ValueListenableBuilder<String>(
            valueListenable: detail,
            builder: (_, v, __) => Text(v),
          ),
        ],
      ),
    ),
  ).then((_) => dialogOpen = false);

  try {
    final dest = await _downloadDest(file.name);
    await api.downloadToFile(file.shareIdRaw, file.path, dest,
        onProgress: (received, total) {
      if (total > 0) {
        progress.value = received / total;
        detail.value = '${formatSize(received)} / ${formatSize(total)}';
      } else {
        detail.value = '已下载 ${formatSize(received)}';
      }
    });
    if (context.mounted && dialogOpen) Navigator.of(context).pop();
    if (context.mounted) {
      showSnack(context, '已下载到 ${dest.path}',
          action: SnackBarAction(
            label: '打开',
            onPressed: () => OpenFilex.open(dest.path),
          ));
    }
    return dest;
  } catch (e) {
    if (context.mounted && dialogOpen) Navigator.of(context).pop();
    if (context.mounted) showError(context, e);
    return null;
  } finally {
    progress.dispose();
    detail.dispose();
  }
}

/// 下载并直接用系统应用打开（PDF/Office 等文档预览）。
Future<void> downloadAndOpen(
    BuildContext context, ApiClient api, FileEntry file) async {
  final f = await downloadWithProgress(context, api, file);
  if (f != null) {
    final r = await OpenFilex.open(f.path);
    if (r.type != ResultType.done && context.mounted) {
      showSnack(context, '没有可打开此文件的应用，文件已保存');
    }
  }
}

// ---------- 文件操作菜单（长按 / 更多按钮） ----------

Future<void> showFileActions(
  BuildContext context, {
  required ApiClient api,
  required FileEntry file,
  bool canDownload = true,
  bool canDelete = false,
  VoidCallback? onChanged,
}) async {
  final action = await showModalBottomSheet<String>(
    context: context,
    builder: (ctx) => SafeArea(
      child: Column(
        mainAxisSize: MainAxisSize.min,
        children: [
          ListTile(
            leading: FileThumb(api: api, file: file, size: 40),
            title: Text(file.name,
                maxLines: 2, overflow: TextOverflow.ellipsis),
            subtitle: Text(fileSubtitle(file, showShare: true)),
          ),
          const Divider(height: 1),
          ListTile(
            leading: Icon(file.favorite ? Icons.star : Icons.star_border,
                color: const Color(0xFFF2B544)),
            title: Text(file.favorite ? '取消收藏' : '收藏'),
            onTap: () => Navigator.pop(ctx, 'favorite'),
          ),
          if (canDownload)
            ListTile(
              leading: const Icon(Icons.download_outlined),
              title: const Text('下载到手机'),
              onTap: () => Navigator.pop(ctx, 'download'),
            ),
          ListTile(
            leading: const Icon(Icons.info_outline),
            title: const Text('详情'),
            onTap: () => Navigator.pop(ctx, 'detail'),
          ),
          if (canDelete)
            ListTile(
              leading: Icon(Icons.delete_outline,
                  color: Theme.of(ctx).colorScheme.error),
              title: Text('删除',
                  style: TextStyle(color: Theme.of(ctx).colorScheme.error)),
              onTap: () => Navigator.pop(ctx, 'delete'),
            ),
        ],
      ),
    ),
  );
  if (action == null || !context.mounted) return;
  switch (action) {
    case 'favorite':
      try {
        await api.setFavorite(file.shareIdRaw, file.path, !file.favorite);
        file.favorite = !file.favorite;
        onChanged?.call();
        if (context.mounted) {
          showSnack(context, file.favorite ? '已收藏' : '已取消收藏');
        }
      } catch (e) {
        if (context.mounted) showError(context, e);
      }
      break;
    case 'download':
      await downloadWithProgress(context, api, file);
      break;
    case 'detail':
      if (!context.mounted) return;
      await showDialog<void>(
        context: context,
        builder: (ctx) => AlertDialog(
          title: const Text('文件详情'),
          content: Text(
            '名称：${file.name}\n'
            '大小：${formatSize(file.size)}\n'
            '修改时间：${formatDate(file.mtime)}\n'
            '所在共享：${file.shareName}\n'
            '路径：/${file.path}',
          ),
          actions: [
            TextButton(
                onPressed: () => Navigator.pop(ctx), child: const Text('关闭')),
          ],
        ),
      );
      break;
    case 'delete':
      final ok = await confirmDialog(
        context,
        title: '删除文件',
        content: '确定删除「${file.name}」吗？文件会移入回收站，可在回收站恢复。',
        confirmText: '删除',
        destructive: true,
      );
      if (!ok || !context.mounted) return;
      try {
        await api.deleteFile(file.shareIdRaw, file.path);
        onChanged?.call();
        if (context.mounted) showSnack(context, '已移入回收站');
      } catch (e) {
        if (context.mounted) showError(context, e);
      }
      break;
  }
}
