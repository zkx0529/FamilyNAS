import 'dart:convert';

import 'package:shared_preferences/shared_preferences.dart';

import 'models.dart';

/// 本地存储：服务器列表、当前服务器、每个服务器的 token 与用户信息。
class AppStorage {
  static const _kServers = 'servers';
  static const _kCurrent = 'current_server';

  final SharedPreferences _prefs;
  AppStorage(this._prefs);

  static Future<AppStorage> load() async =>
      AppStorage(await SharedPreferences.getInstance());

  List<String> get servers => _prefs.getStringList(_kServers) ?? const [];

  String? get currentServer => _prefs.getString(_kCurrent);

  Future<void> addServer(String baseUrl) async {
    final list = List<String>.from(servers);
    if (!list.contains(baseUrl)) {
      list.insert(0, baseUrl);
      await _prefs.setStringList(_kServers, list);
    }
    await _prefs.setString(_kCurrent, baseUrl);
  }

  Future<void> removeServer(String baseUrl) async {
    final list = List<String>.from(servers)..remove(baseUrl);
    await _prefs.setStringList(_kServers, list);
    await clearSession(baseUrl);
    if (currentServer == baseUrl) {
      if (list.isNotEmpty) {
        await _prefs.setString(_kCurrent, list.first);
      } else {
        await _prefs.remove(_kCurrent);
      }
    }
  }

  Future<void> setCurrentServer(String baseUrl) async {
    await addServer(baseUrl);
  }

  String? tokenFor(String baseUrl) => _prefs.getString('token::$baseUrl');

  User? userFor(String baseUrl) {
    final s = _prefs.getString('user::$baseUrl');
    if (s == null) return null;
    try {
      return User.fromJson(Map<String, dynamic>.from(jsonDecode(s) as Map));
    } catch (_) {
      return null;
    }
  }

  Future<void> saveSession(String baseUrl, String token, User user) async {
    await _prefs.setString('token::$baseUrl', token);
    await _prefs.setString('user::$baseUrl', jsonEncode(user.toJson()));
  }

  Future<void> clearSession(String baseUrl) async {
    await _prefs.remove('token::$baseUrl');
    await _prefs.remove('user::$baseUrl');
  }
}
