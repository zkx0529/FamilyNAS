import 'package:flutter/material.dart';

import '../api.dart';
import '../widgets/common.dart';
import '../widgets/paged_file_list.dart';

class SearchPage extends StatefulWidget {
  final ApiClient api;
  const SearchPage({super.key, required this.api});

  @override
  State<SearchPage> createState() => _SearchPageState();
}

class _SearchPageState extends State<SearchPage> {
  final _controller = TextEditingController();
  String _query = '';
  String? _type; // null=全部
  bool _searched = false;

  static const _types = <(String?, String)>[
    (null, '全部'),
    ('video', '视频'),
    ('image', '图片'),
    ('audio', '音频'),
    ('document', '文档'),
    ('other', '其他'),
  ];

  @override
  void dispose() {
    _controller.dispose();
    super.dispose();
  }

  void _submit() {
    setState(() {
      _query = _controller.text.trim();
      _searched = true;
    });
    FocusScope.of(context).unfocus();
  }

  @override
  Widget build(BuildContext context) {
    return Column(
      children: [
        Padding(
          padding: const EdgeInsets.fromLTRB(16, 16, 16, 8),
          child: TextField(
            controller: _controller,
            textInputAction: TextInputAction.search,
            onSubmitted: (_) => _submit(),
            decoration: InputDecoration(
              hintText: '搜索文件名…',
              prefixIcon: const Icon(Icons.search),
              border: OutlineInputBorder(
                  borderRadius: BorderRadius.circular(28)),
              suffixIcon: IconButton(
                icon: const Icon(Icons.arrow_forward),
                tooltip: '搜索',
                onPressed: _submit,
              ),
            ),
          ),
        ),
        SingleChildScrollView(
          scrollDirection: Axis.horizontal,
          padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 4),
          child: Row(
            children: _types
                .map((t) => Padding(
                      padding: const EdgeInsets.only(right: 8),
                      child: ChoiceChip(
                        label: Text(t.$2),
                        selected: _type == t.$1,
                        onSelected: (_) => setState(() {
                          _type = t.$1;
                          if (_query.isNotEmpty) _searched = true;
                        }),
                      ),
                    ))
                .toList(),
          ),
        ),
        Expanded(
          child: !_searched
              ? const EmptyState(
                  icon: Icons.search, text: '输入关键词，搜索所有共享文件夹')
              : PagedFileList(
                  api: widget.api,
                  grid: _type == 'image' || _type == 'video',
                  reloadKey: '$_query::$_type',
                  emptyText: '没有找到相关文件',
                  loader: (page) => widget.api
                      .search(q: _query, type: _type, page: page),
                ),
        ),
      ],
    );
  }
}
