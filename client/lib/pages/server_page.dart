import 'package:flutter/material.dart';

import '../api.dart';
import '../format.dart';
import '../storage.dart';
import '../widgets/common.dart';
import 'qr_scan_page.dart';

/// 服务器选择/添加页。选定并通过健康检查后回调 onSelected(baseUrl)。
class ServerPage extends StatefulWidget {
  final AppStorage storage;
  final void Function(String baseUrl) onSelected;
  const ServerPage({super.key, required this.storage, required this.onSelected});

  @override
  State<ServerPage> createState() => _ServerPageState();
}

class _ServerPageState extends State<ServerPage> {
  final _controller = TextEditingController();
  bool _busy = false;
  String? _status;

  @override
  void dispose() {
    _controller.dispose();
    super.dispose();
  }

  Future<void> _connect(String rawInput) async {
    final baseUrl = normalizeServerUrl(rawInput);
    if (baseUrl == null) {
      showSnack(context, '地址格式不正确，请输入如 192.168.1.100:8787');
      return;
    }
    setState(() {
      _busy = true;
      _status = '正在连接 ${displayServer(baseUrl)}…';
    });
    try {
      final health = await ApiClient(baseUrl).health();
      await widget.storage.addServer(baseUrl);
      if (!mounted) return;
      if (health.setupRequired) {
        await showDialog<void>(
          context: context,
          builder: (ctx) => AlertDialog(
            title: const Text('尚未初始化'),
            content: const Text(
                '这台服务器还没有创建管理员账号。请先在电脑浏览器打开网页端创建管理员账号，然后再回来登录。'),
            actions: [
              FilledButton(
                  onPressed: () => Navigator.pop(ctx),
                  child: const Text('知道了')),
            ],
          ),
        );
        if (!mounted) return;
      } else {
        showSnack(context,
            '已连接到 ${health.name}${health.version.isEmpty ? '' : ' v${health.version}'}');
      }
      widget.onSelected(baseUrl);
    } catch (e) {
      if (mounted) {
        setState(() => _status = null);
        showError(context, e);
      }
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _scan() async {
    final result = await Navigator.of(context).push<String>(
      MaterialPageRoute(builder: (_) => const QrScanPage()),
    );
    if (result == null || !mounted) return;
    _controller.text = result;
    await _connect(result);
  }

  Future<void> _deleteServer(String baseUrl) async {
    final ok = await confirmDialog(
      context,
      title: '删除服务器',
      content: '确定删除 ${displayServer(baseUrl)} 吗？该服务器的登录状态也会一并清除。',
      confirmText: '删除',
      destructive: true,
    );
    if (!ok) return;
    await widget.storage.removeServer(baseUrl);
    if (mounted) setState(() {});
  }

  @override
  Widget build(BuildContext context) {
    final servers = widget.storage.servers;
    final current = widget.storage.currentServer;
    return Scaffold(
      appBar: AppBar(title: const Text('家庭NAS')),
      body: ListView(
        padding: const EdgeInsets.all(20),
        children: [
          const SizedBox(height: 12),
          Icon(Icons.storage_outlined,
              size: 72, color: Theme.of(context).colorScheme.primary),
          const SizedBox(height: 16),
          Text('连接家里的 NAS',
              textAlign: TextAlign.center,
              style: Theme.of(context).textTheme.headlineSmall),
          const SizedBox(height: 8),
          Text(
            '输入电脑的局域网地址（端口默认 8787），\n或扫描管理页面上的二维码。',
            textAlign: TextAlign.center,
            style: Theme.of(context).textTheme.bodyMedium?.copyWith(
                color: Theme.of(context).colorScheme.onSurfaceVariant),
          ),
          const SizedBox(height: 28),
          TextField(
            controller: _controller,
            keyboardType: TextInputType.url,
            autocorrect: false,
            decoration: const InputDecoration(
              labelText: '服务器地址',
              hintText: '例如 192.168.1.100:8787',
              prefixIcon: Icon(Icons.dns_outlined),
              border: OutlineInputBorder(),
            ),
            onSubmitted: _busy ? null : _connect,
          ),
          if (_status != null) ...[
            const SizedBox(height: 12),
            Row(
              children: [
                const SizedBox(
                    width: 18,
                    height: 18,
                    child: CircularProgressIndicator(strokeWidth: 2)),
                const SizedBox(width: 10),
                Expanded(child: Text(_status!)),
              ],
            ),
          ],
          const SizedBox(height: 16),
          FilledButton.icon(
            onPressed: _busy ? null : () => _connect(_controller.text),
            icon: const Icon(Icons.link),
            label: const Text('测试并连接'),
            style: FilledButton.styleFrom(
                minimumSize: const Size.fromHeight(52)),
          ),
          const SizedBox(height: 12),
          OutlinedButton.icon(
            onPressed: _busy ? null : _scan,
            icon: const Icon(Icons.qr_code_scanner),
            label: const Text('扫码添加'),
            style: OutlinedButton.styleFrom(
                minimumSize: const Size.fromHeight(52)),
          ),
          if (servers.isNotEmpty) ...[
            const SizedBox(height: 32),
            Text('已保存的服务器',
                style: Theme.of(context).textTheme.titleMedium),
            const SizedBox(height: 8),
            ...servers.map((s) => Card(
                  child: ListTile(
                    leading: const Icon(Icons.storage_outlined),
                    title: Text(displayServer(s)),
                    subtitle: Text(s == current ? '当前服务器' : '点按连接'),
                    trailing: IconButton(
                      icon: const Icon(Icons.delete_outline),
                      tooltip: '删除',
                      onPressed: _busy ? null : () => _deleteServer(s),
                    ),
                    onTap: _busy ? null : () => _connect(s),
                    onLongPress: _busy ? null : () => _deleteServer(s),
                  ),
                )),
          ],
        ],
      ),
    );
  }
}
