import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:just_audio/just_audio.dart';
import 'package:video_player/video_player.dart';

import '../api.dart';
import '../format.dart';
import '../models.dart';
import '../widgets/common.dart';

const _textExts = {
  'txt', 'md', 'markdown', 'log', 'json', 'xml', 'csv', 'ini', 'yaml',
  'yml', 'srt', 'lrc', 'text',
};

/// 文件预览：图片左右滑、视频播放、音频播放列表、文本内览、其他下载打开。
class PreviewPage extends StatefulWidget {
  final ApiClient api;
  final List<FileEntry> files;
  final int initialIndex;
  final bool canDownload;
  final bool canDelete;
  final VoidCallback? onChanged;

  const PreviewPage({
    super.key,
    required this.api,
    required this.files,
    required this.initialIndex,
    this.canDownload = true,
    this.canDelete = false,
    this.onChanged,
  });

  @override
  State<PreviewPage> createState() => _PreviewPageState();
}

class _PreviewPageState extends State<PreviewPage> {
  late int _index;

  @override
  void initState() {
    super.initState();
    _index = widget.initialIndex.clamp(0, widget.files.length - 1);
  }

  FileEntry get _file => widget.files[_index];

  /// 同类文件子集（图片/视频/音频在子集内前后切换）
  List<FileEntry> get _subset {
    final cat = _file.category;
    if (cat == 'image' || cat == 'video' || cat == 'audio') {
      return widget.files.where((f) => f.category == cat && !f.isDir).toList();
    }
    return [_file];
  }

  void _onSubsetIndex(int subsetIndex) {
    final target = _subset[subsetIndex];
    final i = widget.files.indexOf(target);
    if (i >= 0 && i != _index) setState(() => _index = i);
  }

  Future<void> _toggleFavorite() async {
    try {
      await widget.api
          .setFavorite(_file.shareIdRaw, _file.path, !_file.favorite);
      setState(() => _file.favorite = !_file.favorite);
      widget.onChanged?.call();
    } catch (e) {
      if (mounted) showError(context, e);
    }
  }

  Widget _body() {
    final f = _file;
    final subset = _subset;
    final subsetIndex = subset.indexOf(f);
    switch (f.category) {
      case 'image':
        return _ImageViewer(
          key: const ValueKey('images'),
          api: widget.api,
          images: subset,
          initialIndex: subsetIndex < 0 ? 0 : subsetIndex,
          onIndexChanged: _onSubsetIndex,
        );
      case 'video':
        return _VideoView(
          key: ValueKey('video::${f.shareId}::${f.path}'),
          api: widget.api,
          file: f,
          canDownload: widget.canDownload,
          hasPrev: subsetIndex > 0,
          hasNext: subsetIndex >= 0 && subsetIndex < subset.length - 1,
          onPrev: () => _onSubsetIndex(subsetIndex - 1),
          onNext: () => _onSubsetIndex(subsetIndex + 1),
        );
      case 'audio':
        return _AudioView(
          key: const ValueKey('audios'),
          api: widget.api,
          audios: subset,
          initialIndex: subsetIndex < 0 ? 0 : subsetIndex,
          onIndexChanged: _onSubsetIndex,
        );
      default:
        if (_textExts.contains(f.extLower)) {
          return _TextView(
              key: ValueKey('text::${f.shareId}::${f.path}'),
              api: widget.api,
              file: f);
        }
        return _GenericView(
            api: widget.api, file: f, canDownload: widget.canDownload);
    }
  }

  @override
  Widget build(BuildContext context) {
    final f = _file;
    final dark = f.category == 'image' || f.category == 'video';
    return Scaffold(
      backgroundColor: dark ? Colors.black : null,
      appBar: AppBar(
        backgroundColor: dark ? Colors.black : null,
        foregroundColor: dark ? Colors.white : null,
        title: Text(f.name, maxLines: 1, overflow: TextOverflow.ellipsis),
        actions: [
          IconButton(
            icon: Icon(f.favorite ? Icons.star : Icons.star_border,
                color: f.favorite ? const Color(0xFFF2B544) : null),
            tooltip: f.favorite ? '取消收藏' : '收藏',
            onPressed: _toggleFavorite,
          ),
          if (widget.canDownload)
            IconButton(
              icon: const Icon(Icons.download_outlined),
              tooltip: '下载到手机',
              onPressed: () => downloadWithProgress(context, widget.api, f),
            ),
          IconButton(
            icon: const Icon(Icons.more_vert),
            tooltip: '更多',
            onPressed: () => showFileActions(
              context,
              api: widget.api,
              file: f,
              canDownload: widget.canDownload,
              canDelete: widget.canDelete,
              onChanged: () {
                widget.onChanged?.call();
                if (mounted) setState(() {});
              },
            ),
          ),
        ],
      ),
      body: _body(),
    );
  }
}

// ---------- 图片 ----------

class _ImageViewer extends StatefulWidget {
  final ApiClient api;
  final List<FileEntry> images;
  final int initialIndex;
  final void Function(int) onIndexChanged;
  const _ImageViewer({
    super.key,
    required this.api,
    required this.images,
    required this.initialIndex,
    required this.onIndexChanged,
  });

  @override
  State<_ImageViewer> createState() => _ImageViewerState();
}

class _ImageViewerState extends State<_ImageViewer> {
  late final PageController _pageController;
  late int _current;

  @override
  void initState() {
    super.initState();
    _current = widget.initialIndex;
    _pageController = PageController(initialPage: widget.initialIndex);
  }

  @override
  void dispose() {
    _pageController.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    return Stack(
      children: [
        PageView.builder(
          controller: _pageController,
          itemCount: widget.images.length,
          onPageChanged: (i) {
            setState(() => _current = i);
            widget.onIndexChanged(i);
          },
          itemBuilder: (context, i) {
            final f = widget.images[i];
            return InteractiveViewer(
              minScale: 1,
              maxScale: 5,
              child: Center(
                child: Image.network(
                  widget.api.contentUri(f.shareIdRaw, f.path).toString(),
                  headers: widget.api.authHeaders,
                  fit: BoxFit.contain,
                  loadingBuilder: (_, child, progress) {
                    if (progress == null) return child;
                    return const Center(
                        child: CircularProgressIndicator(color: Colors.white));
                  },
                  errorBuilder: (_, __, ___) => const Center(
                    child: Column(
                      mainAxisSize: MainAxisSize.min,
                      children: [
                        Icon(Icons.broken_image_outlined,
                            color: Colors.white54, size: 56),
                        SizedBox(height: 12),
                        Text('图片加载失败', style: TextStyle(color: Colors.white70)),
                      ],
                    ),
                  ),
                ),
              ),
            );
          },
        ),
        if (widget.images.length > 1)
          Positioned(
            bottom: 20,
            left: 0,
            right: 0,
            child: Center(
              child: Container(
                padding:
                    const EdgeInsets.symmetric(horizontal: 12, vertical: 4),
                decoration: BoxDecoration(
                  color: Colors.black54,
                  borderRadius: BorderRadius.circular(16),
                ),
                child: Text('${_current + 1} / ${widget.images.length}',
                    style: const TextStyle(color: Colors.white)),
              ),
            ),
          ),
      ],
    );
  }
}

// ---------- 视频 ----------

class _VideoView extends StatefulWidget {
  final ApiClient api;
  final FileEntry file;
  final bool canDownload;
  final bool hasPrev;
  final bool hasNext;
  final VoidCallback onPrev;
  final VoidCallback onNext;
  const _VideoView({
    super.key,
    required this.api,
    required this.file,
    required this.canDownload,
    required this.hasPrev,
    required this.hasNext,
    required this.onPrev,
    required this.onNext,
  });

  @override
  State<_VideoView> createState() => _VideoViewState();
}

class _VideoViewState extends State<_VideoView> {
  VideoPlayerController? _controller;
  Uri? _currentUrl; // 当前（或正在切换到的）播放地址
  bool _ready = false; // 已有可播放的 controller
  bool _showControls = true;
  double? _dragValue;

  FileMeta? _meta;
  bool _metaLoading = true;
  String _quality = 'original'; // 目标清晰度：original | 1080 | 720 | 480
  String _playingQuality = 'original'; // 实际在播的清晰度
  String? _failedQuality; // 最近一次失败的清晰度（供「重试」）
  TranscodeJob? _job;
  Timer? _pollTimer;
  int _pollFailures = 0;
  String? _playlistJobKey; // 已用其 playlist 初始化过的 jobId
  bool _switching = false; // 切换清晰度/字幕中（旧画面保留播放）
  String? _notice; // 信息横幅（可关闭）
  String? _error; // 全屏错误（无可播画面时）
  String? _bannerError; // 有画面时的错误横幅（可重试/关闭）
  bool _autoFallbackTried = false;
  int _gen = 0; // 播放意图代次，过期异步结果直接丢弃

  // 下一次 controller 初始化要恢复的进度/播放状态
  Duration _pendingStartAt = Duration.zero;
  bool _pendingAutoplay = true;

  SubtitleTrack? _subtitle;
  String? _subtitleVtt;
  final Map<String, String> _subtitleCache = {};
  int _subtitleReq = 0;

  MediaInfo? get _media => _meta?.media;
  TranscodeInfo? get _transcodeInfo => _meta?.transcode;
  List<SubtitleTrack> get _subtitles => _media?.subtitles ?? const [];

  @override
  void initState() {
    super.initState();
    _bootstrap();
  }

  @override
  void dispose() {
    _gen++;
    _cancelPoll();
    _controller?.removeListener(_onUpdate);
    _controller?.dispose();
    super.dispose();
  }

  // ---------- 启动决策 ----------

  Future<void> _bootstrap() async {
    final gen = ++_gen;
    FileMeta? meta;
    try {
      meta = await widget.api
          .getFileMeta(widget.file.shareIdRaw, widget.file.path);
    } catch (_) {
      meta = null; // 拿不到媒体信息就按原画直放兜底
    }
    if (!mounted || gen != _gen) return;
    setState(() {
      _meta = meta;
      _metaLoading = false;
    });
    final media = meta?.media;
    final tc = meta?.transcode;
    if (media == null || media.directPlayAndroid) {
      if (meta == null) {
        setState(() => _notice = '未能获取媒体信息，已尝试原画播放');
      }
      _playOriginal(gen: gen);
    } else if (tc != null && tc.usable) {
      final reason = media.directPlayReason;
      setState(() => _notice = reason.isEmpty
          ? '该视频格式无法直接播放，已自动转码'
          : '该视频无法直接播放（$reason），已自动转码');
      _startTranscode(_cappedQuality(tc, media), gen: gen);
    } else {
      setState(() => _notice = (tc != null && tc.available && !tc.enabled)
          ? '该视频格式可能不受支持，且服务器未开启转码，已尝试原画播放'
          : '该视频格式可能不受支持，服务器转码不可用，已尝试原画播放');
      _playOriginal(gen: gen);
    }
  }

  /// 默认清晰度按源视频高度封顶：≤480→480，≤720→720。
  String _cappedQuality(TranscodeInfo tc, MediaInfo media) {
    var cap = 1080;
    if (media.height > 0 && media.height <= 480) {
      cap = 480;
    } else if (media.height > 480 && media.height <= 720) {
      cap = 720;
    }
    var want = int.tryParse(tc.defaultQuality) ?? 720;
    if (want > cap) want = cap;
    final options = tc.qualities
        .map(int.tryParse)
        .whereType<int>()
        .toList()
      ..sort();
    if (options.isEmpty) return '$want';
    final notAbove = options.where((q) => q <= want).toList();
    return '${notAbove.isNotEmpty ? notAbove.last : options.first}';
  }

  // ---------- 播放意图 ----------

  void _playOriginal({
    required int gen,
    Duration startAt = Duration.zero,
    bool autoplay = true,
  }) {
    _cancelPoll();
    setState(() {
      _quality = 'original';
      _job = null;
      _playlistJobKey = null;
      _error = null;
      _bannerError = null;
      _switching = _ready;
    });
    _pendingStartAt = startAt;
    _pendingAutoplay = autoplay;
    _initController(
      widget.api.contentUri(widget.file.shareIdRaw, widget.file.path),
      gen: gen,
    );
  }

  Future<void> _startTranscode(
    String quality, {
    required int gen,
    Duration startAt = Duration.zero,
    bool autoplay = true,
  }) async {
    _cancelPoll();
    setState(() {
      _quality = quality;
      _job = null;
      _playlistJobKey = null;
      _error = null;
      _bannerError = null;
      _switching = _ready;
      _pollFailures = 0;
    });
    _pendingStartAt = startAt;
    _pendingAutoplay = autoplay;
    TranscodeJob job;
    try {
      job = await widget.api
          .startTranscode(widget.file.shareIdRaw, widget.file.path, quality);
    } catch (e) {
      if (!mounted || gen != _gen) return;
      _fail(gen,
          e is ApiException ? e.message : '转码启动失败，请稍后重试', quality);
      return;
    }
    if (!mounted || gen != _gen) return;
    _handleJob(job, gen: gen);
  }

  void _handleJob(TranscodeJob job, {required int gen}) {
    setState(() => _job = job);
    if (job.isError) {
      _cancelPoll();
      final detail = job.error;
      _fail(
        gen,
        (detail == null || detail.isEmpty) ? '转码失败，请稍后重试' : '转码失败：$detail',
        _quality,
      );
      return;
    }
    final playlist = job.playlistUrl;
    if (playlist != null && _playlistJobKey != job.jobId) {
      _playlistJobKey = job.jobId;
      // playlistUrl 里的签名 token 鉴权分片，同时继续带 Authorization。
      _initController(widget.api.resolveServerUrl(playlist), gen: gen);
    }
    if (job.isDone) {
      _cancelPoll();
      if (playlist == null && !_ready) {
        _fail(gen, '转码已完成，但服务器未返回播放地址，请重试', _quality);
      }
      return;
    }
    _schedulePoll(gen);
  }

  void _schedulePoll(int gen) {
    _cancelPoll();
    _pollTimer = Timer(const Duration(milliseconds: 1500), () async {
      final job = _job;
      if (!mounted || gen != _gen || job == null) return;
      try {
        final next = await widget.api.transcodeStatus(job.rawJobId);
        _pollFailures = 0;
        if (!mounted || gen != _gen) return;
        _handleJob(next, gen: gen);
      } catch (e) {
        if (!mounted || gen != _gen) return;
        _pollFailures++;
        if (_pollFailures >= 5) {
          _fail(
            gen,
            e is ApiException ? e.message : '转码状态查询失败，请重试',
            _quality,
          );
        } else {
          _schedulePoll(gen);
        }
      }
    });
  }

  void _cancelPoll() {
    _pollTimer?.cancel();
    _pollTimer = null;
  }

  /// 失败收尾：有画面在播就横幅提示并回退清晰度标记，
  /// 没画面就全屏错误（重试 / 原画播放 / 下载）。
  void _fail(int gen, String message, String failedQuality) {
    _cancelPoll();
    if (!mounted || gen != _gen) return;
    setState(() {
      _switching = false;
      _failedQuality = failedQuality;
      _quality = _playingQuality;
      if (_ready) {
        _bannerError = message;
      } else {
        _error = message;
      }
    });
  }

  // ---------- controller 初始化 / 切换 ----------

  Future<void> _initController(Uri url, {required int gen}) async {
    _currentUrl = url;
    final usedVtt = _subtitleVtt;
    final c = VideoPlayerController.networkUrl(
      url,
      httpHeaders: widget.api.authHeaders,
      // video_player 2.9：closedCaptionFile 是 Future<ClosedCaptionFile>。
      closedCaptionFile:
          usedVtt == null ? null : Future.value(WebVTTCaptionFile(usedVtt)),
    );
    c.addListener(_onUpdate);
    try {
      await c.initialize();
    } catch (_) {
      c.removeListener(_onUpdate);
      await c.dispose();
      if (!mounted || gen != _gen) return;
      _onInitFailure(gen);
      return;
    }
    if (!mounted || gen != _gen) {
      c.removeListener(_onUpdate);
      await c.dispose();
      return;
    }
    final old = _controller;
    setState(() {
      _controller = c;
      _ready = true;
      _switching = false;
      _error = null;
      _playingQuality = _quality;
    });
    if (old != null && old != c) {
      old.removeListener(_onUpdate);
      await old.dispose();
    }
    final startAt = _pendingStartAt;
    _pendingStartAt = Duration.zero;
    if (startAt > Duration.zero) {
      try {
        await c.seekTo(startAt);
      } catch (_) {
        // 转码未到该位置等情况下 seek 可能失败，尽力而为
      }
    }
    if (!mounted || gen != _gen) return;
    if (_pendingAutoplay) {
      await c.play();
    }
    // 初始化期间用户换了字幕：用新字幕再初始化一次当前地址。
    if (mounted && gen == _gen && usedVtt != _subtitleVtt) {
      _reinitCurrent();
    }
  }

  void _onInitFailure(int gen) {
    if (_quality != 'original') {
      _fail(gen, '转码视频加载失败，请重试或改用原画播放', _quality);
      return;
    }
    // 原画直放失败但转码可用：自动转码兜底一次。
    final tc = _transcodeInfo;
    final media = _media;
    if (!_ready && !_autoFallbackTried && tc != null && tc.usable) {
      _autoFallbackTried = true;
      setState(() => _notice = '原画播放失败，已自动切换转码');
      _startTranscode(
        media == null ? tc.defaultQuality : _cappedQuality(tc, media),
        gen: gen,
        startAt: _pendingStartAt,
        autoplay: _pendingAutoplay,
      );
      return;
    }
    _fail(gen, '视频加载失败，可能是格式不受支持。\n可下载后用其他应用播放。', 'original');
  }

  /// 用当前地址重新初始化（换字幕用），保留进度与播放状态。
  void _reinitCurrent() {
    final url = _currentUrl;
    if (url == null) return;
    final gen = ++_gen;
    _pendingStartAt = _controller?.value.position ?? Duration.zero;
    _pendingAutoplay = _controller?.value.isPlaying ?? true;
    setState(() => _switching = _ready);
    _initController(url, gen: gen);
    // 转码还在进行时，轮询要跟上新代次继续查进度。
    if (_job?.isActive ?? false) _schedulePoll(gen);
  }

  void _onUpdate() {
    if (!mounted) return;
    final v = _controller?.value;
    setState(() {
      if (v != null && v.hasError && _ready && _bannerError == null) {
        // errorDescription 是英文原文，不直接展示。
        _bannerError = '播放出错，可尝试切换清晰度或原画播放';
        _failedQuality = _playingQuality;
      }
    });
  }

  // ---------- 用户操作 ----------

  void _selectQuality(String quality) {
    final jobActive = _job?.isActive ?? false;
    if (quality == _playingQuality && _ready && !_switching) return;
    if (quality == _quality && jobActive) return;
    final gen = ++_gen;
    final position = _controller?.value.position ?? Duration.zero;
    final playing = _controller?.value.isPlaying ?? true;
    if (quality == 'original') {
      _playOriginal(gen: gen, startAt: position, autoplay: playing);
    } else {
      _startTranscode(quality,
          gen: gen, startAt: position, autoplay: playing);
    }
  }

  void _retry() {
    final quality = _failedQuality ?? _quality;
    final gen = ++_gen;
    final position = _controller?.value.position ?? Duration.zero;
    final playing = _controller?.value.isPlaying ?? true;
    if (quality == 'original') {
      _playOriginal(gen: gen, startAt: position, autoplay: playing);
    } else {
      _startTranscode(quality,
          gen: gen, startAt: position, autoplay: playing);
    }
  }

  Future<void> _selectSubtitle(SubtitleTrack? track) async {
    if (track?.id == _subtitle?.id) return;
    final req = ++_subtitleReq;
    String? vtt;
    if (track != null) {
      vtt = _subtitleCache[track.id];
      if (vtt == null) {
        try {
          vtt = await widget.api.fetchSubtitleVtt(
              widget.file.shareIdRaw, widget.file.path, track.id);
          _subtitleCache[track.id] = vtt;
        } catch (e) {
          if (mounted && req == _subtitleReq) showError(context, e);
          return;
        }
      }
    }
    if (!mounted || req != _subtitleReq) return;
    setState(() {
      _subtitle = track;
      _subtitleVtt = vtt;
    });
    // 还没开始播（等转码 playlist 等）：下一次初始化会自动带上字幕。
    if (!_ready || _currentUrl == null) return;
    _reinitCurrent();
  }

  Future<void> _fullscreen() async {
    final c = _controller;
    if (c == null || !_ready) return;
    await Navigator.of(context).push(
      MaterialPageRoute(
          builder: (_) => _FullscreenVideo(controller: c),
          fullscreenDialog: true),
    );
  }

  // ---------- 展示文案 ----------

  String _qualityLabel(String quality) =>
      quality == 'original' ? '原画' : '${quality}p';

  String _transcodeStatusText() {
    final job = _job;
    if (job == null) return '正在加载视频…';
    final encoderLabel = switch (job.encoder) {
      'h264_qsv' => '硬件加速',
      'libx264' => '软件编码',
      _ => (_transcodeInfo?.hwAccel ?? false) ? '硬件加速' : '软件编码',
    };
    if (job.status == 'queued') return '排队转码中 · $encoderLabel';
    final pct = job.progressPercent;
    return pct == null
        ? '转码中 · $encoderLabel'
        : '转码中 $pct% · $encoderLabel';
  }

  String? _mediaInfoText() {
    final m = _media;
    if (m == null) return null;
    final parts = <String>[];
    if (m.width > 0 && m.height > 0) parts.add('${m.width}×${m.height}');
    if (m.videoCodec.isNotEmpty) parts.add(_codecLabel(m.videoCodec));
    if (m.audioCodecs.isNotEmpty) {
      parts.add(m.audioCodecs.map(_codecLabel).join('/'));
    }
    if (m.container.isNotEmpty) parts.add(m.container.toUpperCase());
    if (m.durationSec > 0) {
      parts.add(formatDuration(Duration(seconds: m.durationSec.round())));
    }
    return parts.isEmpty ? null : parts.join(' · ');
  }

  String _codecLabel(String codec) => switch (codec.toLowerCase()) {
        'h264' || 'avc' => 'H.264',
        'hevc' || 'h265' => 'H.265',
        'av1' => 'AV1',
        'vp9' => 'VP9',
        'vp8' => 'VP8',
        'mpeg4' => 'MPEG-4',
        'aac' => 'AAC',
        'mp3' => 'MP3',
        'ac3' => 'AC-3',
        'eac3' => 'E-AC-3',
        'dts' => 'DTS',
        'flac' => 'FLAC',
        'opus' => 'Opus',
        _ => codec.toUpperCase(),
      };

  // ---------- 界面 ----------

  Widget _menuLabel(String text, bool selected) {
    return Row(
      children: [
        Icon(selected ? Icons.check : Icons.check,
            size: 18, color: selected ? null : Colors.transparent),
        const SizedBox(width: 8),
        Text(text),
      ],
    );
  }

  Widget _qualityMenu() {
    final tc = _transcodeInfo;
    // 还没拿到 meta 时先允许尝试；meta 明确说不可用/未开启才禁用。
    final transcodeEnabled = tc == null || tc.usable;
    final qualities = (tc != null && tc.qualities.isNotEmpty)
        ? tc.qualities
        : const ['1080', '720', '480'];
    return PopupMenuButton<String>(
      tooltip: '清晰度',
      initialValue: _quality,
      onSelected: _selectQuality,
      itemBuilder: (_) => [
        PopupMenuItem(
          value: 'original',
          child: _menuLabel('原画', _quality == 'original'),
        ),
        for (final q in qualities)
          PopupMenuItem(
            value: q,
            enabled: transcodeEnabled,
            child: _menuLabel(
              transcodeEnabled ? '${q}p' : '${q}p（转码不可用）',
              _quality == q,
            ),
          ),
      ],
      child: Container(
        padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 6),
        decoration: BoxDecoration(
          border: Border.all(color: Colors.white54),
          borderRadius: BorderRadius.circular(16),
        ),
        child: Row(
          mainAxisSize: MainAxisSize.min,
          children: [
            Text(_qualityLabel(_quality),
                style: const TextStyle(color: Colors.white)),
            const Icon(Icons.arrow_drop_down, color: Colors.white, size: 18),
          ],
        ),
      ),
    );
  }

  Widget _subtitleMenu() {
    return PopupMenuButton<String>(
      tooltip: '字幕',
      initialValue: _subtitle?.id ?? 'off',
      onSelected: (value) {
        if (value == 'off') {
          _selectSubtitle(null);
        } else {
          for (final t in _subtitles) {
            if (t.id == value) _selectSubtitle(t);
          }
        }
      },
      itemBuilder: (_) => [
        PopupMenuItem(
          value: 'off',
          child: _menuLabel('关闭字幕', _subtitle == null),
        ),
        for (final t in _subtitles)
          PopupMenuItem(
            value: t.id,
            child: _menuLabel(t.displayLabel, _subtitle?.id == t.id),
          ),
      ],
      child: Icon(
        _subtitle == null
            ? Icons.closed_caption_off_outlined
            : Icons.closed_caption,
        color: Colors.white,
      ),
    );
  }

  Widget _banner({
    required IconData icon,
    required String text,
    bool isError = false,
    VoidCallback? onRetry,
    required VoidCallback onClose,
  }) {
    return Container(
      color: isError ? const Color(0xFF3A1F1F) : const Color(0xFF1F2A3A),
      padding: const EdgeInsets.fromLTRB(12, 6, 4, 6),
      child: Row(
        children: [
          Icon(icon, color: Colors.white70, size: 18),
          const SizedBox(width: 8),
          Expanded(
            child: Text(text,
                style: const TextStyle(color: Colors.white, fontSize: 13)),
          ),
          if (onRetry != null)
            TextButton(onPressed: onRetry, child: const Text('重试')),
          IconButton(
            icon: const Icon(Icons.close, color: Colors.white70, size: 18),
            tooltip: '关闭提示',
            onPressed: onClose,
          ),
        ],
      ),
    );
  }

  Widget _errorView() {
    return Center(
      child: Padding(
        padding: const EdgeInsets.all(32),
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            const Icon(Icons.videocam_off_outlined,
                color: Colors.white54, size: 56),
            const SizedBox(height: 16),
            Text(_error ?? '视频加载失败',
                textAlign: TextAlign.center,
                style: const TextStyle(color: Colors.white70)),
            const SizedBox(height: 20),
            Wrap(
              spacing: 12,
              runSpacing: 12,
              alignment: WrapAlignment.center,
              children: [
                FilledButton.icon(
                  onPressed: _retry,
                  icon: const Icon(Icons.refresh),
                  label: const Text('重试'),
                ),
                if ((_failedQuality ?? _quality) != 'original')
                  OutlinedButton.icon(
                    onPressed: () => _selectQuality('original'),
                    icon: const Icon(Icons.play_circle_outline),
                    label: const Text('原画播放'),
                    style: OutlinedButton.styleFrom(
                        foregroundColor: Colors.white),
                  ),
                if (widget.canDownload)
                  OutlinedButton.icon(
                    onPressed: () => downloadWithProgress(
                        context, widget.api, widget.file),
                    icon: const Icon(Icons.download_outlined),
                    label: const Text('下载视频'),
                    style: OutlinedButton.styleFrom(
                        foregroundColor: Colors.white),
                  ),
              ],
            ),
          ],
        ),
      ),
    );
  }

  Widget _loadingView() {
    final pct = _job?.progressPercent;
    return Center(
      child: Padding(
        padding: const EdgeInsets.all(32),
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            const CircularProgressIndicator(color: Colors.white),
            const SizedBox(height: 16),
            Text(
              _metaLoading ? '正在获取媒体信息…' : _transcodeStatusText(),
              textAlign: TextAlign.center,
              style: const TextStyle(color: Colors.white70),
            ),
            if (_job != null && pct != null) ...[
              const SizedBox(height: 16),
              SizedBox(
                width: 220,
                child: LinearProgressIndicator(
                  value: pct / 100,
                  backgroundColor: Colors.white24,
                  color: Colors.white,
                ),
              ),
            ],
          ],
        ),
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    if (_error != null && !_ready) return _errorView();
    final c = _controller;
    final value = c?.value;
    final duration = value?.duration ?? Duration.zero;
    final position = value?.position ?? Duration.zero;
    final sliderValue = _dragValue ??
        (duration.inMilliseconds == 0
            ? 0.0
            : position.inMilliseconds / duration.inMilliseconds);
    final mediaInfo = _mediaInfoText();
    final jobActive = _job?.isActive ?? false;
    return Column(
      children: [
        Expanded(
          child: GestureDetector(
            onTap: () {
              if (_ready) setState(() => _showControls = !_showControls);
            },
            child: Stack(
              children: [
                Positioned.fill(
                  child: (_ready && c != null && value != null)
                      ? Center(
                          child: AspectRatio(
                            aspectRatio: value.aspectRatio == 0
                                ? 16 / 9
                                : value.aspectRatio,
                            child: Stack(
                              alignment: Alignment.center,
                              children: [
                                VideoPlayer(c),
                                if (value.isBuffering)
                                  const CircularProgressIndicator(
                                      color: Colors.white),
                                if (_showControls && !value.isPlaying)
                                  const Icon(Icons.play_circle_fill,
                                      color: Colors.white70, size: 72),
                                if (value.caption.text.isNotEmpty)
                                  Positioned(
                                    left: 16,
                                    right: 16,
                                    bottom: 12,
                                    child: ClosedCaption(
                                        text: value.caption.text),
                                  ),
                              ],
                            ),
                          ),
                        )
                      : _loadingView(),
                ),
                if (_ready && (jobActive || _switching))
                  Positioned(
                    top: 12,
                    left: 12,
                    child: Container(
                      padding: const EdgeInsets.symmetric(
                          horizontal: 10, vertical: 5),
                      decoration: BoxDecoration(
                        color: Colors.black54,
                        borderRadius: BorderRadius.circular(14),
                      ),
                      child: Text(
                        _switching && !jobActive
                            ? '正在切换…'
                            : _transcodeStatusText(),
                        style: const TextStyle(
                            color: Colors.white, fontSize: 12),
                      ),
                    ),
                  ),
              ],
            ),
          ),
        ),
        if (_bannerError != null)
          _banner(
            icon: Icons.error_outline,
            text: _bannerError!,
            isError: true,
            onRetry: _retry,
            onClose: () => setState(() => _bannerError = null),
          )
        else if (_notice != null)
          _banner(
            icon: Icons.info_outline,
            text: _notice!,
            onClose: () => setState(() => _notice = null),
          ),
        if (_showControls)
          Container(
            color: Colors.black,
            padding: const EdgeInsets.fromLTRB(8, 4, 8, 16),
            child: Column(
              mainAxisSize: MainAxisSize.min,
              children: [
                if (mediaInfo != null)
                  Padding(
                    padding: const EdgeInsets.only(top: 4),
                    child: Text(mediaInfo,
                        style: const TextStyle(
                            color: Colors.white54, fontSize: 12)),
                  ),
                Row(
                  children: [
                    Text(formatDuration(position),
                        style: const TextStyle(color: Colors.white)),
                    Expanded(
                      child: Slider(
                        value: sliderValue.clamp(0.0, 1.0),
                        onChanged: (_ready && c != null)
                            ? (v) => setState(() => _dragValue = v)
                            : null,
                        onChangeEnd: (_ready && c != null)
                            ? (v) {
                                c.seekTo(duration * v);
                                setState(() => _dragValue = null);
                              }
                            : null,
                      ),
                    ),
                    Text(formatDuration(duration),
                        style: const TextStyle(color: Colors.white)),
                  ],
                ),
                Row(
                  mainAxisAlignment: MainAxisAlignment.center,
                  children: [
                    IconButton(
                      icon: const Icon(Icons.skip_previous,
                          color: Colors.white),
                      tooltip: '上一个视频',
                      onPressed: widget.hasPrev ? widget.onPrev : null,
                    ),
                    IconButton(
                      icon: Icon(
                          (value?.isPlaying ?? false)
                              ? Icons.pause_circle_filled
                              : Icons.play_circle_fill,
                          color: Colors.white,
                          size: 48),
                      onPressed: (_ready && c != null && value != null)
                          ? () => value.isPlaying ? c.pause() : c.play()
                          : null,
                    ),
                    IconButton(
                      icon:
                          const Icon(Icons.skip_next, color: Colors.white),
                      tooltip: '下一个视频',
                      onPressed: widget.hasNext ? widget.onNext : null,
                    ),
                    const SizedBox(width: 8),
                    _qualityMenu(),
                    if (_subtitles.isNotEmpty) ...[
                      const SizedBox(width: 4),
                      _subtitleMenu(),
                    ],
                    IconButton(
                      icon:
                          const Icon(Icons.fullscreen, color: Colors.white),
                      tooltip: '全屏',
                      onPressed: _ready ? _fullscreen : null,
                    ),
                  ],
                ),
              ],
            ),
          ),
      ],
    );
  }
}

class _FullscreenVideo extends StatefulWidget {
  final VideoPlayerController controller;
  const _FullscreenVideo({required this.controller});

  @override
  State<_FullscreenVideo> createState() => _FullscreenVideoState();
}

class _FullscreenVideoState extends State<_FullscreenVideo> {
  @override
  void initState() {
    super.initState();
    SystemChrome.setPreferredOrientations([
      DeviceOrientation.landscapeLeft,
      DeviceOrientation.landscapeRight,
    ]);
    SystemChrome.setEnabledSystemUIMode(SystemUiMode.immersiveSticky);
    widget.controller.addListener(_onUpdate);
  }

  void _onUpdate() {
    if (mounted) setState(() {});
  }

  @override
  void dispose() {
    widget.controller.removeListener(_onUpdate);
    SystemChrome.setPreferredOrientations(DeviceOrientation.values);
    SystemChrome.setEnabledSystemUIMode(SystemUiMode.edgeToEdge);
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final c = widget.controller;
    return Scaffold(
      backgroundColor: Colors.black,
      body: GestureDetector(
        onTap: () => c.value.isPlaying ? c.pause() : c.play(),
        child: Stack(
          children: [
            Center(
              child: AspectRatio(
                aspectRatio:
                    c.value.aspectRatio == 0 ? 16 / 9 : c.value.aspectRatio,
                child: Stack(
                  alignment: Alignment.center,
                  children: [
                    VideoPlayer(c),
                    if (c.value.caption.text.isNotEmpty)
                      Positioned(
                        left: 24,
                        right: 24,
                        bottom: 20,
                        child: ClosedCaption(text: c.value.caption.text),
                      ),
                  ],
                ),
              ),
            ),
            if (!c.value.isPlaying)
              const Center(
                child: Icon(Icons.play_circle_fill,
                    color: Colors.white70, size: 72),
              ),
            Positioned(
              top: 16,
              right: 16,
              child: IconButton(
                icon: const Icon(Icons.fullscreen_exit, color: Colors.white),
                tooltip: '退出全屏',
                onPressed: () => Navigator.of(context).pop(),
              ),
            ),
          ],
        ),
      ),
    );
  }
}

// ---------- 音频 ----------

class _AudioView extends StatefulWidget {
  final ApiClient api;
  final List<FileEntry> audios;
  final int initialIndex;
  final void Function(int) onIndexChanged;
  const _AudioView({
    super.key,
    required this.api,
    required this.audios,
    required this.initialIndex,
    required this.onIndexChanged,
  });

  @override
  State<_AudioView> createState() => _AudioViewState();
}

class _AudioViewState extends State<_AudioView> {
  final AudioPlayer _player = AudioPlayer();
  StreamSubscription<int?>? _indexSub;
  int _current = 0;
  bool _failed = false;
  double? _dragValue;

  @override
  void initState() {
    super.initState();
    _current = widget.initialIndex;
    _init();
  }

  Future<void> _init() async {
    _indexSub = _player.currentIndexStream.listen((i) {
      if (i != null && i != _current && mounted) {
        setState(() => _current = i);
        widget.onIndexChanged(i);
      }
    });
    try {
      final sources = widget.audios
          .map((f) => AudioSource.uri(
                widget.api.contentUri(f.shareIdRaw, f.path),
                headers: widget.api.authHeaders,
              ))
          .toList();
      await _player.setAudioSource(
        ConcatenatingAudioSource(children: sources),
        initialIndex: widget.initialIndex,
      );
      await _player.play();
    } catch (_) {
      if (mounted) setState(() => _failed = true);
    }
  }

  @override
  void dispose() {
    _indexSub?.cancel();
    _player.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    if (_failed) {
      return const EmptyState(
          icon: Icons.music_off_outlined, text: '音频加载失败，可能是格式不受支持');
    }
    final current = widget.audios[_current.clamp(0, widget.audios.length - 1)];
    return Column(
      children: [
        const SizedBox(height: 32),
        Container(
          width: 160,
          height: 160,
          decoration: BoxDecoration(
            color: Theme.of(context).colorScheme.primaryContainer,
            borderRadius: BorderRadius.circular(24),
          ),
          child: Icon(Icons.music_note,
              size: 80,
              color: Theme.of(context).colorScheme.onPrimaryContainer),
        ),
        const SizedBox(height: 24),
        Padding(
          padding: const EdgeInsets.symmetric(horizontal: 32),
          child: Text(current.name,
              textAlign: TextAlign.center,
              maxLines: 2,
              overflow: TextOverflow.ellipsis,
              style: Theme.of(context).textTheme.titleMedium),
        ),
        const SizedBox(height: 8),
        Text(
          '${_current + 1} / ${widget.audios.length}'
          '${current.shareName.isEmpty ? '' : ' · ${current.shareName}'}',
          style: Theme.of(context).textTheme.bodySmall?.copyWith(
              color: Theme.of(context).colorScheme.onSurfaceVariant),
        ),
        const SizedBox(height: 16),
        StreamBuilder<Duration>(
          stream: _player.positionStream,
          builder: (context, posSnap) {
            final position = posSnap.data ?? Duration.zero;
            final duration = _player.duration ?? Duration.zero;
            final v = _dragValue ??
                (duration.inMilliseconds == 0
                    ? 0.0
                    : position.inMilliseconds / duration.inMilliseconds);
            return Padding(
              padding: const EdgeInsets.symmetric(horizontal: 24),
              child: Column(
                children: [
                  Slider(
                    value: v.clamp(0.0, 1.0),
                    onChanged: (x) => setState(() => _dragValue = x),
                    onChangeEnd: (x) {
                      _player.seek(duration * x);
                      setState(() => _dragValue = null);
                    },
                  ),
                  Row(
                    mainAxisAlignment: MainAxisAlignment.spaceBetween,
                    children: [
                      Text(formatDuration(position)),
                      Text(formatDuration(duration)),
                    ],
                  ),
                ],
              ),
            );
          },
        ),
        StreamBuilder<PlayerState>(
          stream: _player.playerStateStream,
          builder: (context, snap) {
            final playing = snap.data?.playing ?? false;
            final processing = snap.data?.processingState;
            return Row(
              mainAxisAlignment: MainAxisAlignment.center,
              children: [
                IconButton(
                  iconSize: 40,
                  icon: const Icon(Icons.skip_previous),
                  tooltip: '上一首',
                  onPressed: _player.hasPrevious ? _player.seekToPrevious : null,
                ),
                const SizedBox(width: 16),
                IconButton(
                  iconSize: 72,
                  icon: Icon(playing
                      ? Icons.pause_circle_filled
                      : Icons.play_circle_fill),
                  onPressed: () {
                    if (processing == ProcessingState.completed) {
                      _player.seek(Duration.zero,
                          index: _player.effectiveIndices?.first ?? 0);
                      _player.play();
                    } else if (playing) {
                      _player.pause();
                    } else {
                      _player.play();
                    }
                  },
                ),
                const SizedBox(width: 16),
                IconButton(
                  iconSize: 40,
                  icon: const Icon(Icons.skip_next),
                  tooltip: '下一首',
                  onPressed: _player.hasNext ? _player.seekToNext : null,
                ),
              ],
            );
          },
        ),
        const SizedBox(height: 8),
        const Divider(height: 1),
        Expanded(
          child: ListView.builder(
            itemCount: widget.audios.length,
            itemBuilder: (context, i) {
              final f = widget.audios[i];
              final selected = i == _current;
              return ListTile(
                leading: Icon(
                    selected ? Icons.equalizer : Icons.music_note_outlined,
                    color: selected
                        ? Theme.of(context).colorScheme.primary
                        : null),
                title: Text(f.name,
                    maxLines: 1,
                    overflow: TextOverflow.ellipsis,
                    style: selected
                        ? TextStyle(
                            color: Theme.of(context).colorScheme.primary,
                            fontWeight: FontWeight.bold)
                        : null),
                subtitle: Text(formatSize(f.size)),
                onTap: () async {
                  await _player.seek(Duration.zero, index: i);
                  await _player.play();
                },
              );
            },
          ),
        ),
      ],
    );
  }
}

// ---------- 文本 ----------

class _TextView extends StatelessWidget {
  final ApiClient api;
  final FileEntry file;
  const _TextView({super.key, required this.api, required this.file});

  @override
  Widget build(BuildContext context) {
    return FutureBuilder<String>(
      future: api.fetchText(file.shareIdRaw, file.path),
      builder: (context, snap) {
        if (snap.connectionState == ConnectionState.waiting) {
          return const Center(child: CircularProgressIndicator());
        }
        if (snap.hasError) {
          final e = snap.error;
          return EmptyState(
            icon: Icons.cloud_off,
            text: e is ApiException ? e.message : '加载失败，请稍后重试',
          );
        }
        return SingleChildScrollView(
          padding: const EdgeInsets.all(16),
          child: SelectableText(
            snap.data ?? '',
            style: const TextStyle(fontSize: 15, height: 1.6),
          ),
        );
      },
    );
  }
}

// ---------- 其他文件 ----------

class _GenericView extends StatelessWidget {
  final ApiClient api;
  final FileEntry file;
  final bool canDownload;
  const _GenericView(
      {required this.api, required this.file, required this.canDownload});

  @override
  Widget build(BuildContext context) {
    return Center(
      child: Padding(
        padding: const EdgeInsets.all(32),
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            Icon(fileIcon(file),
                size: 88, color: fileIconColor(context, file)),
            const SizedBox(height: 20),
            Text(file.name,
                textAlign: TextAlign.center,
                style: Theme.of(context).textTheme.titleMedium),
            const SizedBox(height: 8),
            Text(
              '${formatSize(file.size)}'
              '${file.mtime == null ? '' : ' · ${formatDate(file.mtime)}'}'
              '${file.shareName.isEmpty ? '' : '\n所在共享：${file.shareName}'}',
              textAlign: TextAlign.center,
              style: Theme.of(context).textTheme.bodyMedium?.copyWith(
                  color: Theme.of(context).colorScheme.onSurfaceVariant),
            ),
            const SizedBox(height: 28),
            if (canDownload) ...[
              FilledButton.icon(
                onPressed: () => downloadAndOpen(context, api, file),
                icon: const Icon(Icons.open_in_new),
                label: const Text('下载并打开'),
                style: FilledButton.styleFrom(
                    minimumSize: const Size.fromHeight(52)),
              ),
              const SizedBox(height: 12),
              OutlinedButton.icon(
                onPressed: () => downloadWithProgress(context, api, file),
                icon: const Icon(Icons.download_outlined),
                label: const Text('仅下载到手机'),
                style: OutlinedButton.styleFrom(
                    minimumSize: const Size.fromHeight(52)),
              ),
            ] else
              const Text('你没有下载这个文件的权限'),
          ],
        ),
      ),
    );
  }
}
