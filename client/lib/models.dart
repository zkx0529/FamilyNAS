/// 数据模型，与 docs/API.md 契约 v1 对应（v2 新增媒体信息/转码模型）。
///
/// 注意：契约未写明 id 的类型（可能是 int 也可能是 string），
/// 因此 id 一律保留原始 JSON 值（rawId），拼 URL 时 toString()，
/// 放进 JSON body 时原样回传，避免类型对不上被服务端拒绝。

int _toInt(dynamic v) {
  if (v is int) return v;
  if (v is num) return v.toInt();
  if (v is String) return int.tryParse(v) ?? 0;
  return 0;
}

bool _toBool(dynamic v) => v == true || v == 1 || v == 'true';

double _toDouble(dynamic v) {
  if (v is num) return v.toDouble();
  if (v is String) return double.tryParse(v) ?? 0;
  return 0;
}

List<String> _toStringList(dynamic v) => v is List
    ? v.map((e) => e.toString()).where((e) => e.isNotEmpty).toList()
    : const [];

Map<String, dynamic>? _toMapOrNull(dynamic v) =>
    v is Map ? Map<String, dynamic>.from(v) : null;

DateTime? _toDate(dynamic v) {
  if (v is String && v.isNotEmpty) return DateTime.tryParse(v)?.toLocal();
  if (v is num) {
    // 兼容秒/毫秒时间戳
    final ms = v > 100000000000 ? v.toInt() : (v * 1000).toInt();
    return DateTime.fromMillisecondsSinceEpoch(ms);
  }
  return null;
}

class User {
  final dynamic rawId;
  final String username;
  final String displayName;
  final bool isAdmin;

  const User({
    required this.rawId,
    required this.username,
    required this.displayName,
    required this.isAdmin,
  });

  factory User.fromJson(Map<String, dynamic> j) => User(
        rawId: j['id'],
        username: (j['username'] ?? '').toString(),
        displayName: (j['displayName'] ?? j['username'] ?? '').toString(),
        isAdmin: _toBool(j['isAdmin']),
      );

  Map<String, dynamic> toJson() => {
        'id': rawId,
        'username': username,
        'displayName': displayName,
        'isAdmin': isAdmin,
      };
}

class Permissions {
  final bool view;
  final bool download;
  final bool upload;
  final bool delete;

  const Permissions({
    this.view = false,
    this.download = false,
    this.upload = false,
    this.delete = false,
  });

  factory Permissions.fromJson(dynamic j) {
    if (j is! Map) return const Permissions(view: true, download: true);
    final m = Map<String, dynamic>.from(j);
    return Permissions(
      view: _toBool(m['view']),
      download: _toBool(m['download']),
      upload: _toBool(m['upload']),
      delete: _toBool(m['delete']),
    );
  }
}

class Share {
  final dynamic rawId;
  final String name;
  final Permissions permissions;
  final int fileCount;
  final int totalSize;

  const Share({
    required this.rawId,
    required this.name,
    required this.permissions,
    this.fileCount = 0,
    this.totalSize = 0,
  });

  String get id => rawId.toString();

  factory Share.fromJson(Map<String, dynamic> j) => Share(
        rawId: j['id'],
        name: (j['name'] ?? '').toString(),
        permissions: Permissions.fromJson(j['permissions']),
        fileCount: _toInt(j['fileCount']),
        totalSize: _toInt(j['totalSize']),
      );
}

/// 文件条目：统一 browse 的 entries 与 category/search 的 fileObj。
class FileEntry {
  final dynamic shareIdRaw;
  final String shareName;
  final String path; // 共享内相对路径，'/' 分隔
  final String name;
  final bool isDir;
  final int size;
  final DateTime? mtime;
  final String category; // video|image|audio|document|other
  final String ext;
  bool favorite;

  FileEntry({
    required this.shareIdRaw,
    this.shareName = '',
    required this.path,
    required this.name,
    this.isDir = false,
    this.size = 0,
    this.mtime,
    this.category = 'other',
    this.ext = '',
    this.favorite = false,
  });

  String get shareId => shareIdRaw.toString();

  /// browse 接口的 entry（shareId/shareName 由外层补上）
  factory FileEntry.fromBrowseJson(
    Map<String, dynamic> j, {
    required dynamic shareId,
    required String shareName,
  }) =>
      FileEntry(
        shareIdRaw: shareId,
        shareName: shareName,
        path: (j['path'] ?? '').toString(),
        name: (j['name'] ?? '').toString(),
        isDir: _toBool(j['isDir']),
        size: _toInt(j['size']),
        mtime: _toDate(j['mtime']),
        category: (j['category'] ?? 'other').toString(),
        ext: (j['ext'] ?? '').toString().toLowerCase().replaceFirst('.', ''),
        favorite: _toBool(j['favorite']),
      );

  /// category/search/meta 接口的 fileObj
  factory FileEntry.fromFileObj(Map<String, dynamic> j) => FileEntry(
        shareIdRaw: j['shareId'],
        shareName: (j['shareName'] ?? '').toString(),
        path: (j['path'] ?? '').toString(),
        name: (j['name'] ?? '').toString(),
        isDir: false,
        size: _toInt(j['size']),
        mtime: _toDate(j['mtime']),
        category: (j['category'] ?? 'other').toString(),
        ext: (j['ext'] ?? '').toString().toLowerCase().replaceFirst('.', ''),
        favorite: _toBool(j['favorite']),
      );

  String get extLower {
    if (ext.isNotEmpty) return ext;
    final i = name.lastIndexOf('.');
    if (i < 0 || i == name.length - 1) return '';
    return name.substring(i + 1).toLowerCase();
  }
}

class BrowseResult {
  final Share share;
  final String path;
  final List<FileEntry> entries;
  const BrowseResult(
      {required this.share, required this.path, required this.entries});
}

class PagedFiles {
  final List<FileEntry> items;
  final int total;
  final int page;
  final int pageSize;
  const PagedFiles({
    required this.items,
    required this.total,
    required this.page,
    required this.pageSize,
  });
  bool get hasMore => page * pageSize < total;
}

class TrashItem {
  final dynamic rawId;
  final String shareName;
  final String originalPath;
  final String name;
  final int size;
  final DateTime? deletedAt;
  final String deletedBy;

  const TrashItem({
    required this.rawId,
    required this.shareName,
    required this.originalPath,
    required this.name,
    required this.size,
    this.deletedAt,
    this.deletedBy = '',
  });

  factory TrashItem.fromJson(Map<String, dynamic> j) => TrashItem(
        rawId: j['id'],
        shareName: (j['shareName'] ?? '').toString(),
        originalPath: (j['originalPath'] ?? '').toString(),
        name: (j['name'] ?? '').toString(),
        size: _toInt(j['size']),
        deletedAt: _toDate(j['deletedAt']),
        deletedBy: (j['deletedBy'] ?? '').toString(),
      );
}

class HealthInfo {
  final String name;
  final String version;
  final bool setupRequired;
  const HealthInfo(
      {required this.name, required this.version, required this.setupRequired});

  factory HealthInfo.fromJson(Map<String, dynamic> j) => HealthInfo(
        name: (j['name'] ?? 'FamilyNAS').toString(),
        version: (j['version'] ?? '').toString(),
        setupRequired: _toBool(j['setupRequired']),
      );
}

class LoginResult {
  final String token;
  final User user;
  const LoginResult({required this.token, required this.user});
}

// ---------- v2：媒体信息 / 转码 / 字幕 ----------

/// 一条字幕轨：id 形如 'ext:0'（外挂）或 'emb:2'（内嵌）。
class SubtitleTrack {
  final String id;
  final String label;
  final String lang;
  final String source; // external | embedded

  const SubtitleTrack({
    required this.id,
    this.label = '',
    this.lang = '',
    this.source = '',
  });

  factory SubtitleTrack.fromJson(Map<String, dynamic> j) => SubtitleTrack(
        id: (j['id'] ?? '').toString(),
        label: (j['label'] ?? '').toString(),
        lang: (j['lang'] ?? '').toString(),
        source: (j['source'] ?? '').toString(),
      );

  /// 菜单展示名：优先服务端 label，其次语言，最后兜底。
  String get displayLabel {
    if (label.isNotEmpty) return label;
    if (lang.isNotEmpty) return '字幕（$lang）';
    return source == 'embedded' ? '内嵌字幕' : '外挂字幕';
  }
}

/// 视频媒体信息（GET /api/file/meta 的 media 字段，非视频为 null）。
class MediaInfo {
  final String container;
  final String videoCodec;
  final int width;
  final int height;
  final double durationSec;
  final List<String> audioCodecs;
  final bool directPlayWeb;
  final bool directPlayAndroid;
  final String directPlayReason;
  final List<SubtitleTrack> subtitles;

  const MediaInfo({
    this.container = '',
    this.videoCodec = '',
    this.width = 0,
    this.height = 0,
    this.durationSec = 0,
    this.audioCodecs = const [],
    this.directPlayWeb = false,
    this.directPlayAndroid = false,
    this.directPlayReason = '',
    this.subtitles = const [],
  });

  factory MediaInfo.fromJson(Map<String, dynamic> j) {
    final direct = _toMapOrNull(j['directPlay']) ?? const {};
    final subs = j['subtitles'];
    return MediaInfo(
      container: (j['container'] ?? '').toString(),
      videoCodec: (j['videoCodec'] ?? '').toString(),
      width: _toInt(j['width']),
      height: _toInt(j['height']),
      durationSec: _toDouble(j['durationSec']),
      audioCodecs: _toStringList(j['audioCodecs']),
      directPlayWeb: _toBool(direct['web']),
      directPlayAndroid: _toBool(direct['android']),
      directPlayReason: (direct['reason'] ?? '').toString(),
      subtitles: subs is List
          ? subs
              .map((e) => _toMapOrNull(e))
              .whereType<Map<String, dynamic>>()
              .map(SubtitleTrack.fromJson)
              .where((t) => t.id.isNotEmpty)
              .toList()
          : const [],
    );
  }
}

/// 服务器转码能力（GET /api/file/meta 的 transcode 字段）。
class TranscodeInfo {
  final bool available;
  final bool enabled;
  final bool hwAccel;
  final String defaultQuality; // '1080' | '720' | '480'
  final List<String> qualities;

  const TranscodeInfo({
    this.available = false,
    this.enabled = false,
    this.hwAccel = false,
    this.defaultQuality = '720',
    this.qualities = const ['1080', '720', '480'],
  });

  bool get usable => available && enabled;

  factory TranscodeInfo.fromJson(Map<String, dynamic> j) {
    final qs = _toStringList(j['qualities']);
    final dq = (j['defaultQuality'] ?? '').toString();
    return TranscodeInfo(
      available: _toBool(j['available']),
      enabled: _toBool(j['enabled']),
      hwAccel: _toBool(j['hwAccel']),
      defaultQuality: dq.isEmpty ? '720' : dq,
      qualities: qs.isEmpty ? const ['1080', '720', '480'] : qs,
    );
  }
}

/// GET /api/file/meta 的完整响应：文件条目（若有）+ 媒体/转码信息。
class FileMeta {
  final FileEntry? entry;
  final MediaInfo? media;
  final TranscodeInfo? transcode;

  const FileMeta({this.entry, this.media, this.transcode});

  factory FileMeta.fromJson(Map<String, dynamic> j) {
    final mediaMap = _toMapOrNull(j['media']);
    final transcodeMap = _toMapOrNull(j['transcode']);
    // 文件条目可能平铺在顶层，也可能嵌在 file 字段里，两种都兼容。
    final fileMap = _toMapOrNull(j['file']) ??
        ((j.containsKey('name') || j.containsKey('path')) ? j : null);
    return FileMeta(
      entry: fileMap == null ? null : FileEntry.fromFileObj(fileMap),
      media: mediaMap == null ? null : MediaInfo.fromJson(mediaMap),
      transcode:
          transcodeMap == null ? null : TranscodeInfo.fromJson(transcodeMap),
    );
  }
}

/// 转码任务（POST /api/transcode/start 与 GET /api/transcode/status 同构）。
class TranscodeJob {
  final dynamic rawJobId;
  final String status; // queued | running | done | error
  final String quality;
  final String? encoder; // h264_qsv | libx264 | null
  final bool cached;
  final double? progress;
  final String? playlistUrl; // 形如 /api/hls/<jobId>/index.m3u8?t=<token>
  final String? error;

  const TranscodeJob({
    required this.rawJobId,
    this.status = '',
    this.quality = '',
    this.encoder,
    this.cached = false,
    this.progress,
    this.playlistUrl,
    this.error,
  });

  String get jobId => rawJobId.toString();
  bool get isActive => status == 'queued' || status == 'running';
  bool get isDone => status == 'done';
  bool get isError => status == 'error';

  /// 进度百分比 0-100；服务端可能给 0-1 小数也可能给 0-100，两种都兼容。
  /// 无进度时返回 null。
  int? get progressPercent {
    final p = progress;
    if (p == null) return null;
    final pct = p <= 1 ? p * 100 : p;
    return pct.clamp(0, 100).round();
  }

  factory TranscodeJob.fromJson(Map<String, dynamic> j) {
    String? nonEmpty(dynamic v) {
      final s = v?.toString() ?? '';
      return s.isEmpty ? null : s;
    }

    return TranscodeJob(
      rawJobId: j['jobId'],
      status: (j['status'] ?? '').toString(),
      quality: (j['quality'] ?? '').toString(),
      encoder: nonEmpty(j['encoder']),
      cached: _toBool(j['cached']),
      progress: j['progress'] == null ? null : _toDouble(j['progress']),
      playlistUrl: nonEmpty(j['playlistUrl']),
      error: nonEmpty(j['error']),
    );
  }
}
