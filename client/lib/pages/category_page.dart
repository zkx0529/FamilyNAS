import 'package:flutter/material.dart';

import '../api.dart';
import '../format.dart';
import '../widgets/paged_file_list.dart';

/// 分类页：video/image/audio/document/recent/favorite
class CategoryPage extends StatefulWidget {
  final ApiClient api;
  final String category;
  const CategoryPage({super.key, required this.api, required this.category});

  @override
  State<CategoryPage> createState() => _CategoryPageState();
}

class _CategoryPageState extends State<CategoryPage> {
  late bool _grid;
  String _sort = 'mtime';

  @override
  void initState() {
    super.initState();
    _grid = widget.category == 'image' || widget.category == 'video';
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(
        title: Text(categoryLabel(widget.category)),
        actions: [
          IconButton(
            icon: Icon(
                _grid ? Icons.view_list_outlined : Icons.grid_view_outlined),
            tooltip: _grid ? '列表视图' : '网格视图',
            onPressed: () => setState(() => _grid = !_grid),
          ),
          PopupMenuButton<String>(
            icon: const Icon(Icons.sort),
            tooltip: '排序',
            onSelected: (v) => setState(() => _sort = v),
            itemBuilder: (_) => [
              CheckedPopupMenuItem(
                  value: 'mtime',
                  checked: _sort == 'mtime',
                  child: const Text('按修改时间')),
              CheckedPopupMenuItem(
                  value: 'name',
                  checked: _sort == 'name',
                  child: const Text('按名称')),
              CheckedPopupMenuItem(
                  value: 'size',
                  checked: _sort == 'size',
                  child: const Text('按大小')),
            ],
          ),
        ],
      ),
      body: PagedFileList(
        api: widget.api,
        grid: _grid,
        reloadKey: '${widget.category}::$_sort',
        emptyText: widget.category == 'favorite'
            ? '还没有收藏的文件，长按文件可以收藏'
            : '这里还没有${categoryLabel(widget.category)}',
        loader: (page) =>
            widget.api.category(widget.category, page: page, sort: _sort),
      ),
    );
  }
}
