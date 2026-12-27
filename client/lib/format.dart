/// 展示用格式化工具。

String formatSize(int bytes) {
  if (bytes < 0) return '-';
  if (bytes < 1024) return '$bytes B';
  const units = ['KB', 'MB', 'GB', 'TB'];
  var v = bytes / 1024;
  var i = 0;
  while (v >= 1024 && i < units.length - 1) {
    v /= 1024;
    i++;
  }
  final s = v >= 100 ? v.toStringAsFixed(0) : v.toStringAsFixed(1);
  return '$s ${units[i]}';
}

String _two(int n) => n.toString().padLeft(2, '0');

String formatDate(DateTime? d) {
  if (d == null) return '';
  final now = DateTime.now();
  final today = DateTime(now.year, now.month, now.day);
  final day = DateTime(d.year, d.month, d.day);
  final diff = today.difference(day).inDays;
  final hm = '${_two(d.hour)}:${_two(d.minute)}';
  if (diff == 0) return '今天 $hm';
  if (diff == 1) return '昨天 $hm';
  if (d.year == now.year) return '${d.month}月${d.day}日 $hm';
  return '${d.year}年${d.month}月${d.day}日';
}

String formatDuration(Duration d) {
  final h = d.inHours;
  final m = d.inMinutes.remainder(60);
  final s = d.inSeconds.remainder(60);
  if (h > 0) return '$h:${_two(m)}:${_two(s)}';
  return '${_two(m)}:${_two(s)}';
}

/// 服务器地址展示：http://192.168.1.100:8787 -> 192.168.1.100:8787
String displayServer(String baseUrl) =>
    baseUrl.replaceFirst(RegExp(r'^https?://'), '');

String categoryLabel(String cat) => switch (cat) {
      'video' => '视频',
      'image' => '图片',
      'audio' => '音频',
      'document' => '文档',
      'recent' => '最近添加',
      'favorite' => '收藏',
      _ => '文件',
    };
