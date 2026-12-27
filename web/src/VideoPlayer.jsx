import React, { useCallback, useEffect, useRef, useState } from 'react';
// hls.js 体积较大，动态 import 懒加载：只有真正转码播放时才下载，直放/看图不受影响
import { api, contentUrl, subtitleUrl } from './api.js';

// 视频播放器：原画直放 / 服务端转码（HLS）二选一，带画质切换与字幕。
// 模式 mode：null=正在确认格式，'direct'=原画直放，'1080'/'720'/'480'=转码画质。
const QUALITIES = ['1080', '720', '480'];

const CODEC_LABELS = {
  h264: 'H.264', hevc: 'H.265', h265: 'H.265', av1: 'AV1', vp9: 'VP9', vp8: 'VP8',
  mpeg4: 'MPEG-4', mpeg2video: 'MPEG-2', wmv3: 'WMV', vc1: 'VC-1', mjpeg: 'MJPEG',
  aac: 'AAC', mp3: 'MP3', ac3: 'AC-3', eac3: 'E-AC-3', dts: 'DTS', flac: 'FLAC',
  opus: 'Opus', vorbis: 'Vorbis', truehd: 'TrueHD', pcm_s16le: 'PCM',
};
const codecLabel = (c) => (c ? (CODEC_LABELS[String(c).toLowerCase()] || String(c).toUpperCase()) : '');
const encoderLabel = (e) => (e === 'h264_qsv' ? '硬件加速' : e === 'libx264' ? '软件编码' : '');

function formatDuration(sec) {
  if (!sec || !Number.isFinite(sec)) return '';
  const s = Math.round(sec);
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), r = s % 60;
  if (h > 0) return `${h}小时${m}分${r ? `${r}秒` : ''}`;
  if (m > 0) return `${m}分${r ? `${r}秒` : ''}`;
  return `${r}秒`;
}
function formatClock(sec) {
  const s = Math.max(0, Math.floor(sec || 0));
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), r = s % 60;
  const pad = (n) => String(n).padStart(2, '0');
  return h > 0 ? `${h}:${pad(m)}:${pad(r)}` : `${m}:${pad(r)}`;
}

// 默认转码画质不超过源视频高度，避免把低清视频硬拉高
function cappedQuality(defaultQuality, height) {
  if (height && height <= 480) return '480';
  if (height && height <= 720) return '720';
  return QUALITIES.includes(defaultQuality) ? defaultQuality : '720';
}

export default function VideoPlayer({ file, onEnded }) {
  const [meta, setMeta] = useState(null); // {media, transcode} | null=加载中
  const [metaFailed, setMetaFailed] = useState(false);
  const [mode, setMode] = useState(null);
  const [notice, setNotice] = useState(''); // 直放兜底时的中文提示
  const [job, setJob] = useState(null); // 转码任务状态
  const [jobError, setJobError] = useState(''); // 转码请求/播放层面的错误（中文）
  const [directError, setDirectError] = useState(false);
  const [subtitleId, setSubtitleId] = useState('off');
  const [pendingResume, setPendingResume] = useState(0); // 待恢复的播放位置（秒），仅用于状态文案
  const [retryNonce, setRetryNonce] = useState(0);

  const videoRef = useRef(null);
  const hlsRef = useRef(null);
  const resumeRef = useRef(0);
  const wantPlayRef = useRef(true);
  const attachedUrlRef = useRef(null);
  const modeRef = useRef(null);
  modeRef.current = mode;

  const media = meta?.media || null;
  const transcode = meta?.transcode || null;
  const transcodeUsable = !!(transcode?.available && transcode?.enabled);
  const subtitles = media?.subtitles || [];
  const qualities = QUALITIES.filter(q => !transcode?.qualities || transcode.qualities.includes(q));

  const setResume = useCallback((sec) => {
    resumeRef.current = sec;
    setPendingResume(sec);
  }, []);

  // ---------- 字幕轨开关 ----------
  const applySubtitleMode = useCallback(() => {
    const v = videoRef.current;
    if (!v) return;
    for (let i = 0; i < v.textTracks.length; i++) {
      const sub = subtitles[i];
      v.textTracks[i].mode = sub && sub.id === subtitleId ? 'showing' : 'disabled';
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [subtitleId, subtitles.map(s => s.id).join(',')]);

  useEffect(() => { applySubtitleMode(); }, [applySubtitleMode, mode, job?.playlistUrl]);

  // ---------- 恢复播放位置并按需播放 ----------
  // 返回 false 表示目标位置还没转出来（HLS 事件播放列表时长还在增长），先暂停等 duration 增长。
  const applyResumeAndPlay = useCallback(() => {
    const v = videoRef.current;
    if (!v) return;
    const target = resumeRef.current;
    if (target > 1) {
      const dur = v.duration;
      if (Number.isFinite(dur) && dur > 0) {
        if (target < dur - 0.5) {
          try { v.currentTime = target; } catch { /* 忽略 */ }
          setResume(0);
        } else if (modeRef.current === 'direct') {
          setResume(0); // 直放时长是最终时长，目标越界就放弃恢复
        } else {
          v.pause();
          return; // 等转码把时长推过目标位置（durationchange 时重试）
        }
      } else {
        return; // 元数据还没到，等 loadedmetadata
      }
    }
    if (wantPlayRef.current) {
      const p = v.play();
      if (p && p.catch) p.catch(() => { /* 自动播放被浏览器拦截时靠原生控件手动播放 */ });
    }
  }, [setResume]);

  const destroyHls = useCallback(() => {
    if (hlsRef.current) {
      try { hlsRef.current.destroy(); } catch { /* 忽略 */ }
      hlsRef.current = null;
    }
    attachedUrlRef.current = null;
  }, []);

  const resetVideoElement = useCallback(() => {
    const v = videoRef.current;
    if (!v) return;
    v.pause();
    v.removeAttribute('src');
    try { v.load(); } catch { /* 忽略 */ }
  }, []);

  // ---------- 打开视频：拉取媒体信息并决定默认模式 ----------
  useEffect(() => {
    let alive = true;
    api(`/file/meta?shareId=${file.shareId}&path=${encodeURIComponent(file.path)}`)
      .then((data) => {
        if (!alive) return;
        setMeta(data || {});
        const m = data?.media || null;
        const t = data?.transcode || null;
        // 外挂字幕多半是家人特意放的，默认打开第一条；内嵌字幕默认关
        const firstExternal = (m?.subtitles || []).find(s => s.source === 'external');
        if (firstExternal) setSubtitleId(firstExternal.id);
        if (m?.directPlay?.web) {
          setMode('direct');
        } else if (t?.available && t?.enabled) {
          setMode(cappedQuality(t.defaultQuality, m?.height));
        } else {
          setMode('direct');
          const reason = m?.directPlay?.reason ? `${m.directPlay.reason}。` : '';
          const why = t && !t.available
            ? '服务器没有可用的转码组件'
            : t && !t.enabled
              ? '管理员还没有启用转码'
              : '转码不可用';
          setNotice(`${reason}已尝试原画直放；如果没有画面或没有声音，说明这个格式浏览器播不了，而${why}。可以下载到本机用播放器看。`);
        }
      })
      .catch(() => {
        if (!alive) return;
        setMetaFailed(true);
        setMeta({});
        setMode('direct');
        setNotice('没能确认这个视频的格式，已尝试原画直放；如果播不了，可以下载到本机用播放器看。');
      });
    return () => { alive = false; };
    // 组件按文件 key 挂载，file 不会在生命周期内变化
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // ---------- 原画直放 ----------
  useEffect(() => {
    if (mode !== 'direct') return undefined;
    destroyHls();
    setJob(null);
    setJobError('');
    setDirectError(false);
    const v = videoRef.current;
    if (v) {
      v.src = contentUrl(file.shareId, file.path);
      v.load();
    }
    return () => { /* 切走时由下一个模式的 effect 清理 */ };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode]);

  // ---------- 转码播放 ----------
  useEffect(() => {
    if (!mode || mode === 'direct') return undefined;
    let cancelled = false;
    let pollTimer = null;
    destroyHls();
    resetVideoElement();
    setJob(null);
    setJobError('');
    setDirectError(false);

    const attachPlaylist = async (playlistUrl) => {
      const v = videoRef.current;
      if (!v || !playlistUrl || attachedUrlRef.current === playlistUrl) return;
      attachedUrlRef.current = playlistUrl;
      const nativeHls = v.canPlayType('application/vnd.apple.mpegurl');
      const hasMse = 'MediaSource' in window || 'ManagedMediaSource' in window;
      // iOS Safari 等没有 MSE 的浏览器直接用原生 HLS，不必下载 hls.js
      if (nativeHls && !hasMse) {
        v.src = playlistUrl;
        v.load();
        return;
      }
      let Hls;
      try {
        Hls = (await import('hls.js')).default;
      } catch {
        if (cancelled) return;
        if (nativeHls) { v.src = playlistUrl; v.load(); }
        else setJobError('转码播放组件加载失败，可以重试，或者改用原画直放。');
        return;
      }
      if (cancelled || attachedUrlRef.current !== playlistUrl) return;
      if (Hls.isSupported()) {
        const hls = new Hls({
          xhrSetup: (xhr) => { xhr.withCredentials = true; },
        });
        hlsRef.current = hls;
        let networkRetries = 0;
        let mediaRetries = 0;
        hls.on(Hls.Events.MANIFEST_PARSED, () => { if (!cancelled) applyResumeAndPlay(); });
        hls.on(Hls.Events.ERROR, (_evt, data) => {
          if (cancelled || !data?.fatal) return;
          if (data.type === Hls.ErrorTypes.NETWORK_ERROR && networkRetries < 3) {
            networkRetries += 1;
            hls.startLoad();
          } else if (data.type === Hls.ErrorTypes.MEDIA_ERROR && mediaRetries < 2) {
            mediaRetries += 1;
            hls.recoverMediaError();
          } else {
            setJobError('转码视频播放中断了，可以重试，或者改用原画直放。');
          }
        });
        hls.loadSource(playlistUrl);
        hls.attachMedia(v);
      } else if (v.canPlayType('application/vnd.apple.mpegurl')) {
        v.src = playlistUrl;
        v.load();
      } else {
        setJobError('这个浏览器不支持播放转码视频，可以改用原画直放，或者下载到本机看。');
      }
    };

    const handleJob = (j) => {
      if (cancelled || !j) return;
      setJob(j);
      if (j.playlistUrl) attachPlaylist(j.playlistUrl);
      if (j.status === 'error') {
        setJobError(j.error || '转码失败了，可以重试，或者改用原画直放。');
      }
    };

    const poll = (jobId) => {
      pollTimer = setTimeout(async () => {
        if (cancelled) return;
        try {
          const j = await api(`/transcode/status?jobId=${encodeURIComponent(jobId)}`);
          if (cancelled) return;
          handleJob(j);
          if (j.status === 'queued' || j.status === 'running') poll(jobId);
        } catch {
          if (!cancelled) poll(jobId); // 偶发查询失败不打断播放，下一轮再查
        }
      }, 1500);
    };

    (async () => {
      try {
        const j = await api('/transcode/start', {
          method: 'POST',
          body: { shareId: file.shareId, path: file.path, quality: mode },
        });
        if (cancelled) return;
        handleJob(j);
        if (j.status === 'queued' || j.status === 'running') poll(j.jobId);
      } catch (e) {
        if (!cancelled) setJobError(e.message || '转码没能开始，可以重试，或者改用原画直放。');
      }
    })();

    return () => {
      cancelled = true;
      if (pollTimer) clearTimeout(pollTimer);
      destroyHls();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode, retryNonce]);

  // 卸载时彻底清理
  useEffect(() => () => { destroyHls(); }, [destroyHls]);

  // ---------- 切换画质 / 重试 / 回退直放 ----------
  const capturePosition = () => {
    const v = videoRef.current;
    if (!v || !mode) return;
    if (pendingResume <= 0) wantPlayRef.current = !v.paused;
    if (v.currentTime > 1 && pendingResume <= 0) setResume(v.currentTime);
  };
  const switchMode = (next) => {
    if (next === mode) return;
    capturePosition();
    setNotice('');
    setMode(next);
  };
  const retryTranscode = () => {
    capturePosition();
    setRetryNonce(n => n + 1);
  };

  // ---------- 状态文案 ----------
  const transcodeDisabledReason = !transcode
    ? '正在确认转码是否可用'
    : !transcode.available
      ? '服务器没有可用的转码组件'
      : !transcode.enabled
        ? '管理员还没有启用转码'
        : '';

  let statusText = '';
  let statusIsError = false;
  if (!meta) {
    statusText = '正在确认视频格式…';
  } else if (mode === 'direct') {
    statusText = directError
      ? (transcodeUsable
        ? '原画直放失败，这个格式浏览器播不了，试试上面的转码画质。'
        : '原画直放失败，这个格式浏览器播不了，可以下载到本机用播放器看。')
      : '原画直放';
    statusIsError = directError;
  } else if (mode) {
    if (jobError) {
      statusText = jobError;
      statusIsError = true;
    } else if (!job) {
      statusText = '正在准备转码…';
    } else if (job.status === 'queued') {
      statusText = '排队中，等待转码…';
    } else if (job.status === 'running') {
      const pct = job.progress === null || job.progress === undefined
        ? '' : ` ${Math.max(0, Math.min(100, Math.round(job.progress)))}%`;
      const enc = encoderLabel(job.encoder);
      statusText = `转码中${pct}${enc ? ` · ${enc}` : ''}${job.playlistUrl ? '，可以先看' : ''}`;
    } else if (job.status === 'done') {
      const enc = encoderLabel(job.encoder);
      statusText = job.cached ? '已缓存，直接播放' : `转码完成${enc ? ` · ${enc}` : ''}`;
    } else if (job.status === 'error') {
      statusText = job.error || '转码失败了，可以重试，或者改用原画直放。';
      statusIsError = true;
    }
    if (pendingResume > 1 && !statusIsError) {
      statusText += ` · 将从 ${formatClock(pendingResume)} 继续播放`;
    }
  }

  const mediaInfo = media ? [
    media.width && media.height ? `${media.width}×${media.height}` : '',
    codecLabel(media.videoCodec),
    media.container ? String(media.container).toUpperCase() : '',
    media.durationSec ? `时长 ${formatDuration(media.durationSec)}` : '',
    media.audioCodecs?.length ? `音频 ${media.audioCodecs.map(codecLabel).join(' / ')}` : '',
  ].filter(Boolean).join(' · ') : '';

  const showProgress = mode && mode !== 'direct' && job
    && (job.status === 'running' || job.status === 'queued')
    && job.progress !== null && job.progress !== undefined;

  return (
    <div className="video-player-wrap">
      <video
        ref={videoRef}
        className="preview-video"
        controls
        autoPlay
        playsInline
        onEnded={onEnded}
        onLoadedMetadata={() => { applySubtitleMode(); applyResumeAndPlay(); }}
        onDurationChange={() => { if (resumeRef.current > 1) applyResumeAndPlay(); }}
        onError={() => {
          const v = videoRef.current;
          if (modeRef.current === 'direct' && v && v.currentSrc) setDirectError(true);
        }}
      >
        {subtitles.map((sub, i) => (
          <track
            key={sub.id}
            kind="subtitles"
            src={subtitleUrl(file.shareId, file.path, sub.id)}
            label={sub.label || sub.lang || `字幕 ${i + 1}`}
            srcLang={sub.lang || undefined}
          />
        ))}
      </video>

      {showProgress && (
        <div className="video-progress">
          <div style={{ width: `${Math.max(0, Math.min(100, job.progress))}%` }} />
        </div>
      )}

      <div className="video-controls">
        <div className="quality-group" role="group" aria-label="画质">
          <button
            className={`quality-btn ${mode === 'direct' ? 'active' : ''}`}
            disabled={!meta}
            onClick={() => switchMode('direct')}
          >原画（直放）</button>
          {qualities.map(q => (
            <button
              key={q}
              className={`quality-btn ${mode === q ? 'active' : ''}`}
              disabled={!meta || !transcodeUsable}
              title={transcodeUsable ? `转码为 ${q}p 播放` : transcodeDisabledReason}
              onClick={() => switchMode(q)}
            >{q}p</button>
          ))}
        </div>

        {subtitles.length > 0 && (
          <label className="video-select-label">
            字幕
            <select
              className="video-select"
              value={subtitleId}
              onChange={e => setSubtitleId(e.target.value)}
            >
              <option value="off">关闭</option>
              {subtitles.map((sub, i) => (
                <option key={sub.id} value={sub.id}>
                  {sub.label || sub.lang || `字幕 ${i + 1}`}
                </option>
              ))}
            </select>
          </label>
        )}

        <div className={`video-status ${statusIsError ? 'error' : ''}`}>
          <span>{statusText}</span>
          {mode && mode !== 'direct' && statusIsError && (
            <>
              <button className="video-status-btn" onClick={retryTranscode}>重试转码</button>
              <button className="video-status-btn" onClick={() => switchMode('direct')}>改用原画直放</button>
            </>
          )}
        </div>
      </div>

      {(notice || mediaInfo || (meta && !transcodeUsable && !metaFailed)) && (
        <div className="video-info">
          {mediaInfo && <span>{mediaInfo}</span>}
          {notice && <span className="video-notice">{notice}</span>}
          {!notice && meta && !transcodeUsable && mode === 'direct' && media?.directPlay?.web && (
            <span>转码不可用：{transcodeDisabledReason}（原画能直接播，不受影响）</span>
          )}
        </div>
      )}
    </div>
  );
}
