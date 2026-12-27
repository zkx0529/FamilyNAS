import 'package:flutter/material.dart';

import '../api.dart';
import '../format.dart';
import '../models.dart';
import '../storage.dart';
import '../widgets/common.dart';
import 'browse_page.dart';
import 'category_page.dart';
import 'search_page.dart';
import 'trash_page.dart';

class HomeShell extends StatefulWidget {
  final ApiClient api;
  final User user;
  final AppStorage storage;
  final VoidCallback onLogout;
  final VoidCallback onSwitchServer;
  const HomeShell({
    super.key,
    required this.api,
    required this.user,
    required this.storage,
    required this.onLogout,
    required this.onSwitchServer,
  });

  @override
  State<HomeShell> createState() => _HomeShellState();
}

class _HomeShellState extends State<HomeShell> {
  int _tab = 0;
  static const _titles = ['家庭NAS', '搜索', '回收站', '我的'];

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(title: Text(_titles[_tab])),
      body: IndexedStack(
        index: _tab,
        children: [
          _HomeTab(api: widget.api),
          SearchPage(api: widget.api),
          TrashPage(api: widget.api, user: widget.user),
          _MeTab(
            api: widget.api,
            user: widget.user,
            onLogout: widget.onLogout,
            onSwitchServer: widget.onSwitchServer,
          ),
        ],
      ),
      bottomNavigationBar: NavigationBar(
        selectedIndex: _tab,
        onDestinationSelected: (i) => setState(() => _tab = i),
        destinations: const [
          NavigationDestination(
              icon: Icon(Icons.home_outlined),
              selectedIcon: Icon(Icons.home),
              label: '首页'),
          NavigationDestination(
              icon: Icon(Icons.search), label: '搜索'),
          NavigationDestination(
              icon: Icon(Icons.delete_outline),
              selectedIcon: Icon(Icons.delete),
              label: '回收站'),
          NavigationDestination(
              icon: Icon(Icons.person_outline),
              selectedIcon: Icon(Icons.person),
              label: '我的'),
        ],
      ),
    );
  }
}

class _CategoryDef {
  final String key;
  final String label;
  final IconData icon;
  final Color color;
  const _CategoryDef(this.key, this.label, this.icon, this.color);
}

const _categories = [
  _CategoryDef('video', '视频', Icons.movie_outlined, Color(0xFF3E6AE1)),
  _CategoryDef('image', '图片', Icons.image_outlined, Color(0xFF2E9E6B)),
  _CategoryDef('audio', '音频', Icons.music_note_outlined, Color(0xFF8E5BC0)),
  _CategoryDef('document', '文档', Icons.description_outlined, Color(0xFFE08A2E)),
  _CategoryDef('recent', '最近添加', Icons.schedule_outlined, Color(0xFF2E8FA3)),
  _CategoryDef('favorite', '收藏', Icons.star_outline, Color(0xFFF2B544)),
];

class _HomeTab extends StatefulWidget {
  final ApiClient api;
  const _HomeTab({required this.api});

  @override
  State<_HomeTab> createState() => _HomeTabState();
}

class _HomeTabState extends State<_HomeTab> {
  List<Share> _shares = const [];
  bool _loading = true;
  String? _error;

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    try {
      final shares = await widget.api.shares();
      if (!mounted) return;
      setState(() {
        _shares = shares;
        _loading = false;
        _error = null;
      });
    } catch (e) {
      if (!mounted) return;
      setState(() {
        _loading = false;
        _error = e is ApiException ? e.message : '加载失败，请稍后重试';
      });
    }
  }

  @override
  Widget build(BuildContext context) {
    return RefreshIndicator(
      onRefresh: _load,
      child: ListView(
        padding: const EdgeInsets.all(16),
        children: [
          GridView.builder(
            shrinkWrap: true,
            physics: const NeverScrollableScrollPhysics(),
            gridDelegate: const SliverGridDelegateWithFixedCrossAxisCount(
              crossAxisCount: 3,
              crossAxisSpacing: 12,
              mainAxisSpacing: 12,
              childAspectRatio: 1.05,
            ),
            itemCount: _categories.length,
            itemBuilder: (context, i) {
              final c = _categories[i];
              return Card(
                child: InkWell(
                  borderRadius: BorderRadius.circular(12),
                  onTap: () => Navigator.of(context).push(MaterialPageRoute(
                    builder: (_) =>
                        CategoryPage(api: widget.api, category: c.key),
                  )),
                  child: Column(
                    mainAxisAlignment: MainAxisAlignment.center,
                    children: [
                      Icon(c.icon, size: 40, color: c.color),
                      const SizedBox(height: 10),
                      Text(c.label,
                          style: Theme.of(context).textTheme.titleMedium),
                    ],
                  ),
                ),
              );
            },
          ),
          const SizedBox(height: 28),
          Text('共享文件夹', style: Theme.of(context).textTheme.titleLarge),
          const SizedBox(height: 12),
          if (_loading)
            const Padding(
              padding: EdgeInsets.all(32),
              child: Center(child: CircularProgressIndicator()),
            )
          else if (_error != null)
            ErrorRetry(message: _error!, onRetry: _load)
          else if (_shares.isEmpty)
            const Padding(
              padding: EdgeInsets.symmetric(vertical: 32),
              child: EmptyState(
                icon: Icons.folder_off_outlined,
                text: '暂无共享文件夹，请让管理员在网页端添加',
              ),
            )
          else
            ..._shares.map((s) => Card(
                  child: ListTile(
                    leading: const Icon(Icons.folder,
                        color: Color(0xFFF2B544), size: 36),
                    title: Text(s.name),
                    subtitle: Text(shareSubtitle(s)),
                    trailing: const Icon(Icons.chevron_right),
                    onTap: () =>
                        Navigator.of(context).push(MaterialPageRoute(
                      builder: (_) =>
                          BrowsePage(api: widget.api, share: s),
                    )),
                  ),
                )),
        ],
      ),
    );
  }
}

class _MeTab extends StatelessWidget {
  final ApiClient api;
  final User user;
  final VoidCallback onLogout;
  final VoidCallback onSwitchServer;
  const _MeTab({
    required this.api,
    required this.user,
    required this.onLogout,
    required this.onSwitchServer,
  });

  @override
  Widget build(BuildContext context) {
    final name = user.displayName.isEmpty ? user.username : user.displayName;
    return ListView(
      padding: const EdgeInsets.all(16),
      children: [
        Card(
          child: ListTile(
            leading: CircleAvatar(
              radius: 28,
              child: Text(
                  name.isEmpty ? '?' : String.fromCharCode(name.runes.first),
                  style: const TextStyle(fontSize: 22)),
            ),
            title: Text(name, style: Theme.of(context).textTheme.titleLarge),
            subtitle: Text(
                '用户名：${user.username}${user.isAdmin ? ' · 管理员' : ''}'),
          ),
        ),
        const SizedBox(height: 16),
        Card(
          child: Column(
            children: [
              ListTile(
                leading: const Icon(Icons.dns_outlined),
                title: const Text('当前服务器'),
                subtitle: Text(displayServer(api.baseUrl)),
              ),
              const Divider(height: 1),
              ListTile(
                leading: const Icon(Icons.swap_horiz),
                title: const Text('切换服务器'),
                trailing: const Icon(Icons.chevron_right),
                onTap: onSwitchServer,
              ),
              const Divider(height: 1),
              const ListTile(
                leading: Icon(Icons.admin_panel_settings_outlined),
                title: Text('管理后台'),
                subtitle: Text('添加共享、管理用户和权限请用网页端'),
              ),
            ],
          ),
        ),
        const SizedBox(height: 24),
        OutlinedButton.icon(
          onPressed: () async {
            final ok = await confirmDialog(
              context,
              title: '退出登录',
              content: '确定退出当前账号吗？',
              confirmText: '退出',
            );
            if (ok) onLogout();
          },
          icon: Icon(Icons.logout, color: Theme.of(context).colorScheme.error),
          label: Text('退出登录',
              style: TextStyle(color: Theme.of(context).colorScheme.error)),
          style:
              OutlinedButton.styleFrom(minimumSize: const Size.fromHeight(52)),
        ),
        const SizedBox(height: 24),
        Center(
          child: Text('FamilyNAS 1.0.0',
              style: Theme.of(context).textTheme.bodySmall?.copyWith(
                  color: Theme.of(context).colorScheme.onSurfaceVariant)),
        ),
      ],
    );
  }
}
