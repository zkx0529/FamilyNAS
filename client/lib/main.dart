import 'package:flutter/material.dart';

import 'api.dart';
import 'models.dart';
import 'pages/home_page.dart';
import 'pages/login_page.dart';
import 'pages/server_page.dart';
import 'storage.dart';

void main() {
  WidgetsFlutterBinding.ensureInitialized();
  runApp(const FamilyNasApp());
}

class FamilyNasApp extends StatelessWidget {
  const FamilyNasApp({super.key});

  @override
  Widget build(BuildContext context) {
    final scheme = ColorScheme.fromSeed(seedColor: const Color(0xFF3E6AE1));
    return MaterialApp(
      title: 'FamilyNAS',
      debugShowCheckedModeBanner: false,
      theme: ThemeData(
        useMaterial3: true,
        colorScheme: scheme,
      ),
      darkTheme: ThemeData(
        useMaterial3: true,
        colorScheme: ColorScheme.fromSeed(
          seedColor: const Color(0xFF3E6AE1),
          brightness: Brightness.dark,
        ),
      ),
      home: const RootPage(),
    );
  }
}

enum _Stage { loading, server, login, home }

/// 根页面：决定显示选服务器 / 登录 / 主页，并处理自动登录与 401 过期。
class RootPage extends StatefulWidget {
  const RootPage({super.key});

  @override
  State<RootPage> createState() => _RootPageState();
}

class _RootPageState extends State<RootPage> {
  AppStorage? _storage;
  _Stage _stage = _Stage.loading;
  String? _baseUrl;
  ApiClient? _api;
  User? _user;
  String? _bootError;

  @override
  void initState() {
    super.initState();
    ApiClient.onUnauthorized = _handleUnauthorized;
    _boot();
  }

  @override
  void dispose() {
    if (ApiClient.onUnauthorized == _handleUnauthorized) {
      ApiClient.onUnauthorized = null;
    }
    super.dispose();
  }

  Future<void> _boot() async {
    final storage = await AppStorage.load();
    _storage = storage;
    final current = storage.currentServer;
    if (current == null) {
      if (mounted) setState(() => _stage = _Stage.server);
      return;
    }
    await _enterServer(current);
  }

  /// 进入某台服务器：有 token 先验证（/api/me），有效直达主页，否则去登录。
  /// 网络不通时也去登录页（那里可切换服务器），不把用户卡死在启动页。
  Future<void> _enterServer(String baseUrl) async {
    final storage = _storage!;
    await storage.setCurrentServer(baseUrl);
    _baseUrl = baseUrl;
    final token = storage.tokenFor(baseUrl);
    if (token == null || token.isEmpty) {
      if (mounted) setState(() => _stage = _Stage.login);
      return;
    }
    if (mounted) setState(() => _stage = _Stage.loading);
    final api = ApiClient(baseUrl, token: token);
    try {
      final user = await api.me();
      await storage.saveSession(baseUrl, token, user);
      if (!mounted) return;
      setState(() {
        _api = api;
        _user = user;
        _stage = _Stage.home;
      });
    } catch (e) {
      if (e is ApiException && e.isUnauthorized) {
        await storage.clearSession(baseUrl);
      }
      if (!mounted) return;
      setState(() => _stage = _Stage.login);
    }
  }

  void _handleUnauthorized() {
    // 仅主页阶段的 401 视为会话过期；登录页自身的 401（密码错）忽略。
    if (_stage != _Stage.home) return;
    final baseUrl = _baseUrl;
    if (baseUrl != null) {
      _storage?.clearSession(baseUrl);
    }
    if (!mounted) return;
    // 先退回根页面（可能正停在浏览/预览等子页面），再切到登录页
    Navigator.of(context).popUntil((route) => route.isFirst);
    setState(() {
      _api = null;
      _user = null;
      _stage = _Stage.login;
    });
    ScaffoldMessenger.of(context).showSnackBar(
      const SnackBar(content: Text('登录已过期，请重新登录')),
    );
  }

  Future<void> _logout() async {
    final api = _api;
    final baseUrl = _baseUrl;
    if (api != null) await api.logout();
    if (baseUrl != null) await _storage?.clearSession(baseUrl);
    if (!mounted) return;
    setState(() {
      _api = null;
      _user = null;
      _stage = _Stage.login;
    });
  }

  @override
  Widget build(BuildContext context) {
    final storage = _storage;
    switch (_stage) {
      case _Stage.loading:
        return Scaffold(
          body: Center(
            child: Column(
              mainAxisSize: MainAxisSize.min,
              children: [
                Icon(Icons.storage_outlined,
                    size: 64,
                    color: Theme.of(context).colorScheme.primary),
                const SizedBox(height: 20),
                const CircularProgressIndicator(),
                const SizedBox(height: 16),
                Text(_bootError ?? '正在连接…'),
              ],
            ),
          ),
        );
      case _Stage.server:
        return ServerPage(
          storage: storage!,
          onSelected: _enterServer,
        );
      case _Stage.login:
        return LoginPage(
          storage: storage!,
          baseUrl: _baseUrl!,
          onLoggedIn: (api, user) => setState(() {
            _api = api;
            _user = user;
            _stage = _Stage.home;
          }),
          onSwitchServer: () => setState(() => _stage = _Stage.server),
        );
      case _Stage.home:
        return HomeShell(
          api: _api!,
          user: _user!,
          storage: storage!,
          onLogout: _logout,
          onSwitchServer: () => setState(() => _stage = _Stage.server),
        );
    }
  }
}
