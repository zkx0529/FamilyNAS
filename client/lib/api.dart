import 'dart:async';
import 'dart:convert';
import 'dart:io';

import 'package:http/http.dart' as http;

import 'models.dart';

/// 统一异常：message 永远是可直接展示给用户的中文。
class ApiException implements Exception {
  final String message;
  final int? statusCode;
  final String? code;
  const ApiException(this.message, {this.statusCode, this.code});

  bool get isUnauthorized => statusCode == 401;
  bool get isForbidden => statusCode == 403;
  bool get isNetwork => statusCode == null;

  @override
  String toString() => message;
}

const String kNetworkError = '服务器连接失败，请检查地址和网络';

/// 把用户输入的地址规范化为 http://host:port（无尾部斜杠、无路径）。
/// 接受：192.168.1.100 / 192.168.1.100:8787 / http://192.168.1.100:8787/ 等。
/// 无法解析时返回 null。
String? normalizeServerUrl(String input) {
  var s = input.trim();
  if (s.isEmpty) return null;
  if (!s.contains('://')) s = 'http://$s';
  final uri = Uri.tryParse(s);
  if (uri == null || uri.host.isEmpty) return null;
  final scheme = uri.scheme.isEmpty ? 'http' : uri.scheme;
  final port = uri.hasPort ? uri.port : 8787;
  return '$scheme://${uri.host}:$port';
}

class ApiClient {
  /// 任意请求收到 401 时回调（根页面据此跳回登录页）。
  /// 登录接口本身的 401 也会触发，根页面需按当前阶段忽略。
  static void Function()? onUnauthorized;

  /// 形如 http://192.168.1.100:8787（不带 /api）
  final String baseUrl;
  String? token;

  ApiClient(this.baseUrl, {this.token});

  Map<String, String> get authHeaders => {
        if (token != null && token!.isNotEmpty)
          'Authorization': 'Bearer $token',
      };

  Uri _uri(String path, [Map<String, String>? query]) =>
      Uri.parse('$baseUrl$path').replace(queryParameters: query);

  // ---------- 底层请求 ----------

  Future<dynamic> _request(
    String method,
    String path, {
    Map<String, String>? query,
    Object? jsonBody,
    bool auth = true,
  }) async {
    final headers = <String, String>{
      'Accept': 'application/json',
      if (auth) ...authHeaders,
      if (jsonBody != null) 'Content-Type': 'application/json',
    };
    http.Response resp;
    try {
      final uri = _uri(path, query);
      final body = jsonBody == null ? null : jsonEncode(jsonBody);
      switch (method) {
        case 'POST':
          resp = await http
              .post(uri, headers: headers, body: body)
              .timeout(const Duration(seconds: 20));
          break;
        case 'DELETE':
          resp = await http
              .delete(uri, headers: headers, body: body)
              .timeout(const Duration(seconds: 20));
          break;
        default:
          resp = await http
              .get(uri, headers: headers)
              .timeout(const Duration(seconds: 20));
      }
    } on SocketException {
      throw const ApiException(kNetworkError);
    } on TimeoutException {
      throw const ApiException('服务器响应超时，请检查网络后重试');
    } on http.ClientException {
      throw const ApiException(kNetworkError);
    } catch (e) {
      if (e is ApiException) rethrow;
      throw const ApiException(kNetworkError);
    }
    return _decode(resp);
  }

  dynamic _decode(http.Response resp) {
    dynamic data;
    if (resp.body.isNotEmpty) {
      try {
        data = jsonDecode(utf8.decode(resp.bodyBytes));
      } catch (_) {
        data = null;
      }
    }
    if (resp.statusCode >= 200 && resp.statusCode < 300) return data;
    if (resp.statusCode == 401) onUnauthorized?.call();
    // 错误格式 {error: 中文提示, code}
    String? serverMsg;
    String? code;
    if (data is Map) {
      serverMsg = data['error']?.toString();
      code = data['code']?.toString();
    }
    final fallback = switch (resp.statusCode) {
      401 => '登录已过期，请重新登录',
      403 => '没有权限',
      404 => '内容不存在或已被删除',
      429 => '尝试次数过多，请稍后再试',
      _ => '请求失败（${resp.statusCode}），请稍后重试',
    };
    throw ApiException(
      (serverMsg != null && serverMsg.isNotEmpty) ? serverMsg : fallback,
      statusCode: resp.statusCode,
      code: code,
    );
  }

  Map<String, dynamic> _asMap(dynamic d) =>
      d is Map ? Map<String, dynamic>.from(d) : <String, dynamic>{};

  List<dynamic> _asList(dynamic d) => d is List ? d : const [];

  // ---------- 公开 / 鉴权 ----------

  Future<HealthInfo> health() async {
    final d = await _request('GET', '/api/health', auth: false);
    return HealthInfo.fromJson(_asMap(d));
  }

  Future<LoginResult> login(String username, String password) async {
    final d = await _request('POST', '/api/login',
        auth: false, jsonBody: {'username': username, 'password': password});
    final m = _asMap(d);
    final t = (m['token'] ?? '').toString();
    if (t.isEmpty) throw const ApiException('登录失败，服务器返回异常');
    token = t;
    return LoginResult(token: t, user: User.fromJson(_asMap(m['user'])));
  }

  Future<User> me() async {
    final d = await _request('GET', '/api/me');
    return User.fromJson(_asMap(d));
  }

  Future<void> logout() async {
    try {
      await _request('POST', '/api/logout', jsonBody: const {});
    } catch (_) {
      // 注销失败也照常清本地状态
    }
    token = null;
  }

  // ---------- 文件 ----------

  Future<List<Share>> shares() async {
    final d = await _request('GET', '/api/shares');
    return _asList(d)
        .map((e) => Share.fromJson(_asMap(e)))
        .toList(growable: false);
  }

  Future<BrowseResult> browse({
    required dynamic shareId,
    required String path,
    String sort = 'name',
    String order = 'asc',
  }) async {
    final d = await _request('GET', '/api/browse', query: {
      'shareId': shareId.toString(),
      'path': path,
      'sort': sort,
      'order': order,
    });
    final m = _asMap(d);
    final share = Share.fromJson(_asMap(m['share']));
    final entries = _asList(m['entries'])
        .map((e) => FileEntry.fromBrowseJson(_asMap(e),
            shareId: share.rawId, shareName: share.name))
        .toList();
    return BrowseResult(
        share: share, path: (m['path'] ?? path).toString(), entries: entries);
  }

  PagedFiles _paged(dynamic d) {
    final m = _asMap(d);
    return PagedFiles(
      items: _asList(m['items'])
          .map((e) => FileEntry.fromFileObj(_asMap(e)))
          .toList(),
      total: (m['total'] as num?)?.toInt() ?? 0,
      page: (m['page'] as num?)?.toInt() ?? 1,
      pageSize: (m['pageSize'] as num?)?.toInt() ?? 60,
    );
  }

  Future<PagedFiles> category(
    String cat, {
    int page = 1,
    int pageSize = 60,
    String sort = 'mtime',
  }) async {
    final d = await _request('GET', '/api/category/$cat', query: {
      'page': '$page',
      'pageSize': '$pageSize',
      'sort': sort,
    });
    return _paged(d);
  }

  Future<PagedFiles> search({
    required String q,
    String? type,
    int page = 1,
    int pageSize = 60,
  }) async {
    final d = await _request('GET', '/api/search', query: {
      'q': q,
      if (type != null && type.isNotEmpty) 'type': type,
      'page': '$page',
      'pageSize': '$pageSize',
    });
    return _paged(d);
  }

  Future<void> deleteFile(dynamic shareId, String path) async {
    await _request('POST', '/api/file/delete',
        jsonBody: {'shareId': shareId, 'path': path});
  }

  Future<void> setFavorite(dynamic shareId, String path, bool favorite) async {
    await _request('POST', '/api/favorite',
        jsonBody: {'shareId': shareId, 'path': path, 'favorite': favorite});
  }

  Future<List<TrashItem>> trash() async {
    final d = await _request('GET', '/api/trash');
    return _asList(d)
        .map((e) => TrashItem.fromJson(_asMap(e)))
        .toList(growable: false);
  }

  Future<void> trashRestore(dynamic id) async {
    await _request('POST', '/api/trash/restore', jsonBody: {'id': id});
  }

  Future<void> trashPurge(dynamic id) async {
    await _request('POST', '/api/trash/purge', jsonBody: {'id': id});
  }

  // ---------- v2：媒体信息 / 转码 / 字幕 ----------

  /// 文件元信息：视频额外带 media（编码/分辨率/直放判定/字幕轨）
  /// 与 transcode（服务器转码能力）。
  Future<FileMeta> getFileMeta(dynamic shareId, String path) async {
    final d = await _request('GET', '/api/file/meta', query: {
      'shareId': shareId.toString(),
      'path': path,
    });
    return FileMeta.fromJson(_asMap(d));
  }

  /// 启动（或复用缓存的）转码任务，quality 为 '1080'|'720'|'480'。
  Future<TranscodeJob> startTranscode(
      dynamic shareId, String path, String quality) async {
    final d = await _request('POST', '/api/transcode/start', jsonBody: {
      'shareId': shareId,
      'path': path,
      'quality': quality,
    });
    return TranscodeJob.fromJson(_asMap(d));
  }

  Future<TranscodeJob> transcodeStatus(dynamic jobId) async {
    final d = await _request('GET', '/api/transcode/status',
        query: {'jobId': jobId.toString()});
    return TranscodeJob.fromJson(_asMap(d));
  }

  /// 拉取一条字幕轨的 WebVTT 文本（subId 形如 'ext:0' / 'emb:2'）。
  Future<String> fetchSubtitleVtt(
      dynamic shareId, String path, String subId) {
    return _getText(_uri('/api/subtitle', {
      'shareId': shareId.toString(),
      'path': path,
      'sub': subId,
    }));
  }

  /// 把服务端返回的相对路径（如转码 playlistUrl）拼成完整 URL；
  /// 已经是完整 http(s) URL 时原样返回。
  Uri resolveServerUrl(String url) {
    if (url.startsWith('http://') || url.startsWith('https://')) {
      return Uri.parse(url);
    }
    return Uri.parse('$baseUrl${url.startsWith('/') ? '' : '/'}$url');
  }

  /// 带 Bearer 的纯文本 GET（字幕 WebVTT 等非 JSON 响应）。
  Future<String> _getText(Uri uri) async {
    http.Response resp;
    try {
      resp = await http.get(uri, headers: {
        'Accept': 'text/vtt, text/plain, */*',
        ...authHeaders,
      }).timeout(const Duration(seconds: 20));
    } on SocketException {
      throw const ApiException(kNetworkError);
    } on TimeoutException {
      throw const ApiException('服务器响应超时，请检查网络后重试');
    } on http.ClientException {
      throw const ApiException(kNetworkError);
    }
    if (resp.statusCode < 200 || resp.statusCode >= 300) {
      throw _errorFromBody(
          resp.statusCode, utf8.decode(resp.bodyBytes, allowMalformed: true));
    }
    return utf8.decode(resp.bodyBytes, allowMalformed: true);
  }

  // ---------- 内容 URL（预览/缩略图，带 Bearer header 使用） ----------

  Uri contentUri(dynamic shareId, String path, {bool download = false}) =>
      _uri('/api/file/content', {
        'shareId': shareId.toString(),
        'path': path,
        if (download) 'download': '1',
      });

  Uri thumbUri(dynamic shareId, String path, {int w = 320}) =>
      _uri('/api/file/thumb', {
        'shareId': shareId.toString(),
        'path': path,
        'w': '$w',
      });

  /// 读取文本文件内容（txt/md 预览），最多读 maxBytes 字节。
  Future<String> fetchText(dynamic shareId, String path,
      {int maxBytes = 2 * 1024 * 1024}) async {
    final client = http.Client();
    try {
      final req = http.Request('GET', contentUri(shareId, path));
      req.headers.addAll(authHeaders);
      final resp = await client.send(req).timeout(const Duration(seconds: 30));
      if (resp.statusCode < 200 || resp.statusCode >= 300) {
        final body = await resp.stream.bytesToString();
        throw _errorFromBody(resp.statusCode, body);
      }
      final bytes = <int>[];
      await for (final chunk in resp.stream) {
        bytes.addAll(chunk);
        if (bytes.length >= maxBytes) break;
      }
      var text = utf8.decode(bytes, allowMalformed: true);
      if (bytes.length >= maxBytes) text += '\n\n……（文件过大，仅显示前面部分）';
      return text;
    } on SocketException {
      throw const ApiException(kNetworkError);
    } on TimeoutException {
      throw const ApiException('服务器响应超时，请检查网络后重试');
    } on http.ClientException {
      throw const ApiException(kNetworkError);
    } finally {
      client.close();
    }
  }

  ApiException _errorFromBody(int status, String body) {
    if (status == 401) onUnauthorized?.call();
    String? msg;
    String? code;
    try {
      final d = jsonDecode(body);
      if (d is Map) {
        msg = d['error']?.toString();
        code = d['code']?.toString();
      }
    } catch (_) {}
    final fallback = switch (status) {
      401 => '登录已过期，请重新登录',
      403 => '没有权限',
      404 => '内容不存在或已被删除',
      _ => '请求失败（$status），请稍后重试',
    };
    return ApiException(
        (msg != null && msg.isNotEmpty) ? msg : fallback,
        statusCode: status,
        code: code);
  }

  // ---------- 流式下载 / 上传（不占内存） ----------

  /// 下载到本地文件，onProgress(已下载字节, 总字节或 -1)。
  Future<void> downloadToFile(
    dynamic shareId,
    String path,
    File dest, {
    void Function(int received, int total)? onProgress,
  }) async {
    final client = http.Client();
    IOSink? sink;
    try {
      final req =
          http.Request('GET', contentUri(shareId, path, download: true));
      req.headers.addAll(authHeaders);
      final resp = await client.send(req);
      if (resp.statusCode < 200 || resp.statusCode >= 300) {
        final body = await resp.stream.bytesToString();
        throw _errorFromBody(resp.statusCode, body);
      }
      await dest.parent.create(recursive: true);
      sink = dest.openWrite();
      var received = 0;
      final total = resp.contentLength ?? -1;
      await for (final chunk in resp.stream) {
        sink.add(chunk);
        received += chunk.length;
        onProgress?.call(received, total);
      }
      await sink.flush();
      await sink.close();
      sink = null;
    } on SocketException {
      throw const ApiException(kNetworkError);
    } on http.ClientException {
      throw const ApiException(kNetworkError);
    } finally {
      await sink?.close();
      client.close();
    }
  }

  /// 原始 body 上传（契约：POST /api/upload?shareId=&path=<目录>&name=<文件名>）。
  Future<FileEntry> uploadFile({
    required dynamic shareId,
    required String dirPath,
    required File file,
    required String name,
    void Function(int sent, int total)? onProgress,
  }) async {
    final client = http.Client();
    try {
      final total = await file.length();
      final uri = _uri('/api/upload', {
        'shareId': shareId.toString(),
        'path': dirPath,
        'name': name,
      });
      final req = http.StreamedRequest('POST', uri);
      req.headers.addAll(authHeaders);
      req.headers['Content-Type'] = 'application/octet-stream';
      req.contentLength = total;
      var sent = 0;
      final counted = file.openRead().map((chunk) {
        sent += chunk.length;
        onProgress?.call(sent, total);
        return chunk;
      });
      final responseFuture = client.send(req);
      await req.sink.addStream(counted);
      await req.sink.close();
      final resp = await responseFuture;
      final body = await resp.stream.bytesToString();
      if (resp.statusCode < 200 || resp.statusCode >= 300) {
        throw _errorFromBody(resp.statusCode, body);
      }
      dynamic data;
      try {
        data = jsonDecode(body);
      } catch (_) {}
      return FileEntry.fromFileObj(_asMap(data));
    } on SocketException {
      throw const ApiException(kNetworkError);
    } on http.ClientException {
      throw const ApiException(kNetworkError);
    } finally {
      client.close();
    }
  }
}
