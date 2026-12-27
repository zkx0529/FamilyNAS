// API 客户端：token 存 localStorage 以 Bearer 发送；媒体标签走 cookie（登录时服务端已设置）。
const TOKEN_KEY = 'familynas_token';

export const getToken = () => localStorage.getItem(TOKEN_KEY);
export const setToken = (t) => (t ? localStorage.setItem(TOKEN_KEY, t) : localStorage.removeItem(TOKEN_KEY));

let onUnauthorized = null;
export function setUnauthorizedHandler(fn) { onUnauthorized = fn; }

export class ApiError extends Error {
  constructor(status, message, code) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

const STATUS_MESSAGES = {
  400: '请求不正确，请检查后重试',
  401: '登录已失效，请重新登录',
  403: '没有权限进行这个操作',
  404: '要找的内容不存在',
  413: '文件太大了',
  429: '操作太频繁，请稍后再试',
  500: '服务器出错了，请稍后再试',
};

async function parseError(res) {
  let msg = null, code = null;
  try {
    const data = await res.json();
    msg = data.error; code = data.code;
  } catch { /* 非 JSON 错误响应 */ }
  return new ApiError(res.status, msg || STATUS_MESSAGES[res.status] || '出错了，请稍后再试', code);
}

export async function api(path, { method = 'GET', body } = {}) {
  let res;
  try {
    res = await fetch(`/api${path}`, {
      method,
      headers: {
        ...(getToken() ? { Authorization: `Bearer ${getToken()}` } : {}),
        ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
  } catch {
    throw new ApiError(0, '连不上服务器，请确认电脑已开机且在同一 Wi-Fi 下', 'NETWORK');
  }
  if (!res.ok) {
    const err = await parseError(res);
    if (res.status === 401 && onUnauthorized) onUnauthorized();
    throw err;
  }
  if (res.status === 204) return null;
  return res.json();
}

export async function apiText(path) {
  const res = await fetch(`/api${path}`, {
    headers: getToken() ? { Authorization: `Bearer ${getToken()}` } : {},
  });
  if (!res.ok) throw await parseError(res);
  return res.text();
}

// 媒体地址（img/video/audio 标签用，靠 cookie 鉴权）
export const contentUrl = (shareId, path, download = false) =>
  `/api/file/content?shareId=${shareId}&path=${encodeURIComponent(path)}${download ? '&download=1' : ''}`;
export const thumbUrl = (shareId, path, w = 320) =>
  `/api/file/thumb?shareId=${shareId}&path=${encodeURIComponent(path)}&w=${w}`;
// 字幕 WebVTT 地址（<track> 标签用，靠 cookie 鉴权）
export const subtitleUrl = (shareId, path, subId) =>
  `/api/subtitle?shareId=${shareId}&path=${encodeURIComponent(path)}&sub=${encodeURIComponent(subId)}`;

// 原始 body 上传（XHR 拿进度）
export function uploadFile(shareId, dirPath, file, onProgress) {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    const qs = new URLSearchParams({ shareId, path: dirPath, name: file.name });
    xhr.open('POST', `/api/upload?${qs}`);
    xhr.setRequestHeader('Authorization', `Bearer ${getToken()}`);
    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable && onProgress) onProgress(Math.round((e.loaded / e.total) * 100));
    };
    xhr.onload = () => {
      let data = null;
      try { data = JSON.parse(xhr.responseText); } catch { /* ignore */ }
      if (xhr.status >= 200 && xhr.status < 300) resolve(data);
      else reject(new ApiError(xhr.status, data?.error || STATUS_MESSAGES[xhr.status] || '上传失败', data?.code));
    };
    xhr.onerror = () => reject(new ApiError(0, '上传中断，请检查网络后重试', 'NETWORK'));
    xhr.send(file);
  });
}
