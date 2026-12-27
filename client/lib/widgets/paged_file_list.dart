import 'package:flutter/material.dart';

import '../api.dart';
import '../models.dart';
import '../pages/preview_page.dart';
import 'common.dart';

/// 分页文件列表（分类页/搜索页共用）：下拉刷新、滚动到底自动加载更多。
class PagedFileList extends StatefulWidget {
  final ApiClient api;

  /// 按页加载，page 从 1 开始
  final Future<PagedFiles> Function(int page) loader;
  final String emptyText;
  final bool grid;

  /// loader 的标识变化时（换分类/换关键词）自动重新加载
  final Object reloadKey;

  const PagedFileList({
    super.key,
    required this.api,
    required this.loader,
    required this.emptyText,
    required this.reloadKey,
    this.grid = false,
  });

  @override
  State<PagedFileList> createState() => _PagedFileListState();
}

class _PagedFileListState extends State<PagedFileList> {
  final _scroll = ScrollController();
  List<FileEntry> _items = const [];
  int _page = 0;
  int _total = 0;
  bool _loading = true;
  bool _loadingMore = false;
  String? _error;

  @override
  void initState() {
    super.initState();
    _scroll.addListener(_onScroll);
    _loadFirst();
  }

  @override
  void didUpdateWidget(PagedFileList old) {
    super.didUpdateWidget(old);
    if (old.reloadKey != widget.reloadKey) _loadFirst();
  }

  @override
  void dispose() {
    _scroll.dispose();
    super.dispose();
  }

  void _onScroll() {
    if (!_scroll.hasClients) return;
    if (_scroll.position.pixels >=
        _scroll.position.maxScrollExtent - 400) {
      _loadMore();
    }
  }

  Future<void> _loadFirst() async {
    setState(() {
      _loading = true;
      _error = null;
    });
    try {
      final r = await widget.loader(1);
      if (!mounted) return;
      setState(() {
        _items = r.items;
        _page = r.page;
        _total = r.total;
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

  Future<void> _loadMore() async {
    if (_loading || _loadingMore || _items.length >= _total) return;
    setState(() => _loadingMore = true);
    try {
      final r = await widget.loader(_page + 1);
      if (!mounted) return;
      setState(() {
        _items = [..._items, ...r.items];
        _page = r.page;
        _total = r.total;
        _loadingMore = false;
      });
    } catch (e) {
      if (!mounted) return;
      setState(() => _loadingMore = false);
      showError(context, e);
    }
  }

  void _open(FileEntry f) {
    Navigator.of(context).push(MaterialPageRoute(
      builder: (_) => PreviewPage(
        api: widget.api,
        files: _items,
        initialIndex: _items.indexOf(f),
        onChanged: () {
          if (mounted) setState(() {});
        },
      ),
    ));
  }

  void _actions(FileEntry f) {
    showFileActions(
      context,
      api: widget.api,
      file: f,
      onChanged: () {
        if (mounted) setState(() {});
      },
    );
  }

  @override
  Widget build(BuildContext context) {
    if (_loading) return const Center(child: CircularProgressIndicator());
    if (_error != null) {
      return ErrorRetry(message: _error!, onRetry: _loadFirst);
    }
    if (_items.isEmpty) {
      return RefreshIndicator(
        onRefresh: _loadFirst,
        child: ListView(
          children: [
            const SizedBox(height: 160),
            EmptyState(icon: Icons.inbox_outlined, text: widget.emptyText),
          ],
        ),
      );
    }
    final footer = _loadingMore
        ? const Padding(
            padding: EdgeInsets.all(16),
            child: Center(child: CircularProgressIndicator()),
          )
        : (_items.length >= _total && _total > 0
            ? Padding(
                padding: const EdgeInsets.all(16),
                child: Center(
                  child: Text('共 $_total 个文件',
                      style: Theme.of(context).textTheme.bodySmall?.copyWith(
                          color:
                              Theme.of(context).colorScheme.onSurfaceVariant)),
                ),
              )
            : const SizedBox(height: 24));

    if (widget.grid) {
      return RefreshIndicator(
        onRefresh: _loadFirst,
        child: CustomScrollView(
          controller: _scroll,
          slivers: [
            SliverPadding(
              padding: const EdgeInsets.all(12),
              sliver: SliverGrid.builder(
                gridDelegate:
                    const SliverGridDelegateWithFixedCrossAxisCount(
                  crossAxisCount: 3,
                  crossAxisSpacing: 12,
                  mainAxisSpacing: 12,
                  childAspectRatio: 0.72,
                ),
                itemCount: _items.length,
                itemBuilder: (context, i) => FileGridTile(
                  api: widget.api,
                  file: _items[i],
                  onTap: () => _open(_items[i]),
                  onLongPress: () => _actions(_items[i]),
                ),
              ),
            ),
            SliverToBoxAdapter(child: footer),
          ],
        ),
      );
    }
    return RefreshIndicator(
      onRefresh: _loadFirst,
      child: ListView.separated(
        controller: _scroll,
        itemCount: _items.length + 1,
        separatorBuilder: (_, __) => const Divider(height: 1, indent: 72),
        itemBuilder: (context, i) {
          if (i == _items.length) return footer;
          final f = _items[i];
          return FileListTile(
            api: widget.api,
            file: f,
            showShare: true,
            onTap: () => _open(f),
            onLongPress: () => _actions(f),
            trailing: Row(
              mainAxisSize: MainAxisSize.min,
              children: [
                if (f.favorite)
                  const Icon(Icons.star, color: Color(0xFFF2B544), size: 20),
                IconButton(
                  icon: const Icon(Icons.more_vert),
                  tooltip: '更多',
                  onPressed: () => _actions(f),
                ),
              ],
            ),
          );
        },
      ),
    );
  }
}
