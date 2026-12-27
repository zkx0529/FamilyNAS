import 'package:flutter/material.dart';

import '../api.dart';
import '../format.dart';
import '../models.dart';
import '../storage.dart';
import '../widgets/common.dart';

class LoginPage extends StatefulWidget {
  final AppStorage storage;
  final String baseUrl;
  final void Function(ApiClient api, User user) onLoggedIn;
  final VoidCallback onSwitchServer;
  const LoginPage({
    super.key,
    required this.storage,
    required this.baseUrl,
    required this.onLoggedIn,
    required this.onSwitchServer,
  });

  @override
  State<LoginPage> createState() => _LoginPageState();
}

class _LoginPageState extends State<LoginPage> {
  final _username = TextEditingController();
  final _password = TextEditingController();
  bool _busy = false;
  bool _obscure = true;

  @override
  void dispose() {
    _username.dispose();
    _password.dispose();
    super.dispose();
  }

  Future<void> _login() async {
    final u = _username.text.trim();
    final p = _password.text;
    if (u.isEmpty || p.isEmpty) {
      showSnack(context, '请输入用户名和密码');
      return;
    }
    setState(() => _busy = true);
    try {
      final api = ApiClient(widget.baseUrl);
      final result = await api.login(u, p);
      await widget.storage.saveSession(widget.baseUrl, result.token, result.user);
      if (!mounted) return;
      widget.onLoggedIn(api, result.user);
    } catch (e) {
      if (mounted) {
        // 登录失败的 401 给更明确的提示
        if (e is ApiException && e.isUnauthorized) {
          showSnack(context, '用户名或密码不正确');
        } else {
          showError(context, e);
        }
      }
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(title: const Text('登录')),
      body: ListView(
        padding: const EdgeInsets.all(20),
        children: [
          const SizedBox(height: 24),
          Icon(Icons.storage_outlined,
              size: 72, color: Theme.of(context).colorScheme.primary),
          const SizedBox(height: 16),
          Text('家庭NAS',
              textAlign: TextAlign.center,
              style: Theme.of(context).textTheme.headlineSmall),
          const SizedBox(height: 8),
          Text(
            '服务器：${displayServer(widget.baseUrl)}',
            textAlign: TextAlign.center,
            style: Theme.of(context).textTheme.bodyMedium?.copyWith(
                color: Theme.of(context).colorScheme.onSurfaceVariant),
          ),
          const SizedBox(height: 32),
          TextField(
            controller: _username,
            autocorrect: false,
            textInputAction: TextInputAction.next,
            decoration: const InputDecoration(
              labelText: '用户名',
              prefixIcon: Icon(Icons.person_outline),
              border: OutlineInputBorder(),
            ),
          ),
          const SizedBox(height: 16),
          TextField(
            controller: _password,
            obscureText: _obscure,
            textInputAction: TextInputAction.done,
            onSubmitted: _busy ? null : (_) => _login(),
            decoration: InputDecoration(
              labelText: '密码',
              prefixIcon: const Icon(Icons.lock_outline),
              border: const OutlineInputBorder(),
              suffixIcon: IconButton(
                icon: Icon(
                    _obscure ? Icons.visibility_outlined : Icons.visibility_off_outlined),
                onPressed: () => setState(() => _obscure = !_obscure),
              ),
            ),
          ),
          const SizedBox(height: 24),
          FilledButton(
            onPressed: _busy ? null : _login,
            style: FilledButton.styleFrom(
                minimumSize: const Size.fromHeight(52)),
            child: _busy
                ? const SizedBox(
                    width: 22,
                    height: 22,
                    child: CircularProgressIndicator(strokeWidth: 2))
                : const Text('登录'),
          ),
          const SizedBox(height: 12),
          TextButton.icon(
            onPressed: _busy ? null : widget.onSwitchServer,
            icon: const Icon(Icons.swap_horiz),
            label: const Text('切换服务器'),
          ),
        ],
      ),
    );
  }
}
