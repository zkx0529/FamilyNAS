import 'dart:io';

import 'package:file_picker/file_picker.dart';
import 'package:flutter/material.dart';

import '../api.dart';
import '../format.dart';
import '../models.dart';
import '../widgets/common.dart';
import 'preview_page.dart';

/// 共享文件夹浏览：内部维护当前路径，系统返回键先回上一级目录。
class BrowsePage extends StatefulWidget {
  final ApiClient api;
  final Share share;
  const BrowsePage({super.key, required this.api, required this.share});

  @override
  State<BrowsePage> createState() => _BrowsePageState();
}

class _BrowsePageState extends State<BrowsePage> {
  String _path = '';
  Permissions? _permissions;
  List<FileEntry> _entries = const [];
  bool _loading = true;
  String? _error;
  bool _grid = false;
  String _sort = 'name'; // name|size|mtime
  String _order = 'asc';
  bool _uploading = false;

  Permissions get _perms => _permissions ?? widget.share.permissions;

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    setState(() {
      _loading = true;
      _error = null;
    });
    try {
      final r = await widget.api.browse(
        shareId: widget.share.rawId,
        path: _path,
        sort: _sort,
        order: _order,
      );
      if (!mounted) return;
      setState(() {
        _entries = r.entries;
        _permissions = r.share.permissions;
        _loading = false;
      });
    } catch (e) {
      if (!mounted) return;
      setState(() {
        _loading = false;
        _error = e is ApiException ? e.message : '加载失败，请稍后重试';
      });
    }
  }

  String get _parentPath {
    final i = _path.lastIndexOf('/');
    return i < 0 ? '' : _path.substring(0, i);
  }

  void _openDir(String path) {
    setState(() => _path = path);
    _load();
  }

  void _goUp() => _openDir(_parentPath);

  void _openFile(FileEntry file) {
    final files = _entries.where((e) => !e.isDir).toList();
    final index = files.indexOf(file);
    Navigator.of(context).push(MaterialPageRoute(
      builder: (_) => PreviewPage(
        api: widget.api,
        files: files,
        initialIndex: index < 0 ? 0 : index,
        canDownload: _perms.download,
        canDelete: _perms.delete,
        onChanged: () {
          if (mounted) setState(() {});
        },
      ),
    ));
  }

  Future<void> _upload() async {
    final result = await FilePicker.platform.pickFiles(
      allowMultiple: true,
      type: FileType.any,
    );
    if (result == null || result.files.isEmpty || !mounted) return;
    setState(() => _uploading = true);
    final progress = ValueNotifier<double?>(null);
    final detail = ValueNotifier<String>('准备上传…');
    var dialogOpen = true;
    showDialog<void>(
      context: context,
      barrierDismissible: false,
      builder: (ctx) => AlertDialog(
        title: const Text('正在上传'),
        content: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            ValueListenableBuilder<String>(
              valueListenable: detail,
              builder: (_, v, __) =>
                  Text(v, maxLines: 2, overflow: TextOverflow.ellipsis),
            ),
            const SizedBox(height: 16),
            ValueListenableBuilder<double?>(
              valueListenable: progress,
              builder: (_, v, __) => LinearProgressIndicator(value: v),
            ),
          ],
        ),
      ),
    ).then((_) => dialogOpen = false);

    var ok = 0;
    var fail = 0;
    final total = result.files.length;
    for (var i = 0; i < total; i++) {
      final picked = result.files[i];
      final path = picked.path;
      if (path == null) {
        fail++;
        continue;
      }
      detail.value = '(${i + 1}/$total) ${picked.name}';
      progress.value = null;
      try {
        await widget.api.uploadFile(
          shareId: widget.share.rawId,
          dirPath: _path,
          file: File(path),
          name: picked.name,
          onProgress: (sent, size) {
            if (size > 0) progress.value = sent / size;
          },
        );
        ok++;
      } catch (e) {
        fail++;
        if (mounted) showError(context, e);
      }
    }
    if (mounted && dialogOpen) Navigator.of(context).pop();
    progress.dispose();
    detail.dispose();
    if (!mounted) return;
    setState(() => _uploading = false);
    if (ok > 0) {
      showSnack(context,
          fail == 0 ? '已上传 $ok 个文件' : '已上传 $ok 个，失败 $fail 个');
      await _load();
    }
  }

  Widget _breadcrumb() {
    final segments = _path.isEmpty ? <String>[] : _path.split('/');
    final chips = <Widget>[
      ActionChip(
        avatar: const Icon(Icons.home_outlined, size: 18),
        label: Text(widget.share.name),
        onPressed: _path.isEmpty ? null : () => _openDir(''),
      ),
    ];
    var acc = '';
    for (var i = 0; i < segments.length; i++) {
      acc = acc.isEmpty ? segments[i] : '$acc/${segments[i]}';
      final target = acc;
      final isLast = i == segments.length - 1;
      chips.add(const Icon(Icons.chevron_right, size: 18));
      chips.add(ActionChip(
        label: Text(segments[i]),
        onPressed: isLast ? null : () => _openDir(target),
      ));
    }
    return SingleChildScrollView(
      scrollDirection: Axis.horizontal,
      padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 8),
      child: Row(children: chips),
    );
  }

  Widget _sortMenu() {
    return PopupMenuButton<String>(
      icon: const Icon(Icons.sort),
      tooltip: '排序',
      onSelected: (v) {
        if (v == 'toggleOrder') {
          setState(() => _order = _order == 'asc' ? 'desc' : 'asc');
        } else {
          setState(() {
            _sort = v;
            _order = v == 'name' ? 'asc' : 'desc';
          });
        }
        _load();
      },
      itemBuilder: (_) => [
        CheckedPopupMenuItem(
            value: 'name', checked: _sort == 'name', child: const Text('按名称')),
        CheckedPopupMenuItem(
            value: 'size', checked: _sort == 'size', child: const Text('按大小')),
        CheckedPopupMenuItem(
            value: 'mtime',
            checked: _sort == 'mtime',
            child: const Text('按修改时间')),
        const PopupMenuDivider(),
        PopupMenuItem(
          value: 'toggleOrder',
          child: Text(_order == 'asc' ? '当前升序，切换为降序' : '当前降序，切换为升序'),
        ),
      ],
    );
  }

  @override
  Widget build(BuildContext context) {
    return PopScope(
      canPop: _path.isEmpty,
      onPopInvokedWithResult: (didPop, result) {
        if (!didPop) _goUp();
      },
      child: Scaffold(
        appBar: AppBar(
          title: Text(_path.isEmpty
              ? widget.share.name
              : _path.split('/').last),
          actions: [
            IconButton(
              icon: Icon(_grid ? Icons.view_list_outlined : Icons.grid_view_outlined),
              tooltip: _grid ? '列表视图' : '网格视图',
              onPressed: () => setState(() => _grid = !_grid),
            ),
            _sortMenu(),
          ],
        ),
        floatingActionButton: _perms.upload
            ? FloatingActionButton.extended(
                onPressed: _uploading ? null : _upload,
                icon: _uploading
                    ? const SizedBox(
                        width: 20,
                        height: 20,
                        child: CircularProgressIndicator(strokeWidth: 2))
                    : const Icon(Icons.upload_file_outlined),
                label: Text(_uploading ? '上传中…' : '上传'),
              )
            : null,
        body: Column(
          children: [
            _breadcrumb(),
            const Divider(height: 1),
            Expanded(child: _body()),
          ],
        ),
      ),
    );
  }

  Widget _body() {
    if (_loading) return const Center(child: CircularProgressIndicator());
    if (_error != null) return ErrorRetry(message: _error!, onRetry: _load);
    if (_entries.isEmpty) {
      return RefreshIndicator(
        onRefresh: _load,
        child: ListView(
          children: const [
            SizedBox(height: 160),
            EmptyState(icon: Icons.folder_open_outlined, text: '这个文件夹是空的'),
          ],
        ),
      );
    }
    if (_grid) {
      return RefreshIndicator(
        onRefresh: _load,
        child: GridView.builder(
          padding: const EdgeInsets.all(12),
          gridDelegate: const SliverGridDelegateWithFixedCrossAxisCount(
            crossAxisCount: 3,
            crossAxisSpacing: 12,
            mainAxisSpacing: 12,
            childAspectRatio: 0.72,
          ),
          itemCount: _entries.length,
          itemBuilder: (context, i) {
            final f = _entries[i];
            return FileGridTile(
              api: widget.api,
              file: f,
              onTap: () => f.isDir ? _openDir(f.path) : _openFile(f),
              onLongPress: f.isDir
                  ? null
                  : () => showFileActions(
                        context,
                        api: widget.api,
                        file: f,
                        canDownload: _perms.download,
                        canDelete: _perms.delete,
                        onChanged: _load,
                      ),
            );
          },
        ),
      );
    }
    return RefreshIndicator(
      onRefresh: _load,
      child: ListView.separated(
        itemCount: _entries.length,
        separatorBuilder: (_, __) => const Divider(height: 1, indent: 72),
        itemBuilder: (context, i) {
          final f = _entries[i];
          return FileListTile(
            api: widget.api,
            file: f,
            onTap: () => f.isDir ? _openDir(f.path) : _openFile(f),
            onLongPress: f.isDir
                ? null
                : () => showFileActions(
                      context,
                      api: widget.api,
                      file: f,
                      canDownload: _perms.download,
                      canDelete: _perms.delete,
                      onChanged: _load,
                    ),
            trailing: f.isDir
                ? const Icon(Icons.chevron_right)
                : Row(
                    mainAxisSize: MainAxisSize.min,
                    children: [
                      if (f.favorite)
                        const Icon(Icons.star,
                            color: Color(0xFFF2B544), size: 20),
                      IconButton(
                        icon: const Icon(Icons.more_vert),
                        tooltip: '更多',
                        onPressed: () => showFileActions(
                          context,
                          api: widget.api,
                          file: f,
                          canDownload: _perms.download,
                          canDelete: _perms.delete,
                          onChanged: _load,
                        ),
                      ),
                    ],
                  ),
          );
        },
      ),
    );
  }
}

// 供首页等处复用的小工具
String shareSubtitle(Share s) {
  final parts = <String>[];
  if (s.fileCount > 0) parts.add('${s.fileCount} 个文件');
  if (s.totalSize > 0) parts.add(formatSize(s.totalSize));
  final p = s.permissions;
  final flags = <String>[
    if (p.download) '可下载',
    if (p.upload) '可上传',
    if (p.delete) '可删除',
  ];
  if (flags.isNotEmpty) parts.add(flags.join(' · '));
  return parts.isEmpty ? '共享文件夹' : parts.join(' · ');
}
