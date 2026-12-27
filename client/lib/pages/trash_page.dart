import 'package:flutter/material.dart';

import '../api.dart';
import '../format.dart';
import '../models.dart';
import '../widgets/common.dart';

class TrashPage extends StatefulWidget {
  final ApiClient api;
  final User user;
  const TrashPage({super.key, required this.api, required this.user});

  @override
  State<TrashPage> createState() => _TrashPageState();
}

class _TrashPageState extends State<TrashPage> {
  List<TrashItem> _items = const [];
  bool _loading = true;
  String? _error;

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
      final items = await widget.api.trash();
      if (!mounted) return;
      setState(() {
        _items = items;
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

  Future<void> _restore(TrashItem item) async {
    try {
      await widget.api.trashRestore(item.rawId);
      if (!mounted) return;
      showSnack(context, '已恢复「${item.name}」');
      await _load();
    } catch (e) {
      if (mounted) showError(context, e);
    }
  }

  Future<void> _purge(TrashItem item) async {
    final ok = await confirmDialog(
      context,
      title: '永久删除',
      content: '确定永久删除「${item.name}」吗？删除后无法恢复。',
      confirmText: '永久删除',
      destructive: true,
    );
    if (!ok || !mounted) return;
    try {
      await widget.api.trashPurge(item.rawId);
      if (!mounted) return;
      showSnack(context, '已永久删除');
      await _load();
    } catch (e) {
      if (mounted) showError(context, e);
    }
  }

  @override
  Widget build(BuildContext context) {
    if (_loading) return const Center(child: CircularProgressIndicator());
    if (_error != null) return ErrorRetry(message: _error!, onRetry: _load);
    if (_items.isEmpty) {
      return RefreshIndicator(
        onRefresh: _load,
        child: ListView(
          children: const [
            SizedBox(height: 160),
            EmptyState(icon: Icons.delete_outline, text: '回收站是空的'),
          ],
        ),
      );
    }
    return RefreshIndicator(
      onRefresh: _load,
      child: ListView.separated(
        itemCount: _items.length,
        separatorBuilder: (_, __) => const Divider(height: 1, indent: 72),
        itemBuilder: (context, i) {
          final item = _items[i];
          final subtitle = [
            formatSize(item.size),
            if (item.shareName.isNotEmpty) item.shareName,
            if (item.deletedAt != null) '删除于 ${formatDate(item.deletedAt)}',
            if (item.deletedBy.isNotEmpty) '由 ${item.deletedBy} 删除',
          ].join(' · ');
          return ListTile(
            leading: const CircleAvatar(
              child: Icon(Icons.insert_drive_file_outlined),
            ),
            title:
                Text(item.name, maxLines: 2, overflow: TextOverflow.ellipsis),
            subtitle: Text(subtitle),
            trailing: Row(
              mainAxisSize: MainAxisSize.min,
              children: [
                IconButton(
                  icon: const Icon(Icons.restore_from_trash_outlined),
                  tooltip: '恢复',
                  onPressed: () => _restore(item),
                ),
                if (widget.user.isAdmin)
                  IconButton(
                    icon: Icon(Icons.delete_forever_outlined,
                        color: Theme.of(context).colorScheme.error),
                    tooltip: '永久删除',
                    onPressed: () => _purge(item),
                  ),
              ],
            ),
          );
        },
      ),
    );
  }
}
