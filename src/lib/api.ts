import { actionLoader } from '../utils/actionLoaderStore';

let adminToken: string | null = null;
let studentToken: string | null = null;
let teacherToken: string | null = null;

export interface RequestLoaderMeta {
  /** Override the default inferred action loader title */
  actionLabel?: string;
  /** Override the default inferred action loader subtitle */
  actionDetail?: string;
  /** Disable the global action loader for background mutations */
  silent?: boolean;
  /** Set false for non-blocking top shimmer only */
  blocking?: boolean;
}

export function setAdminToken(token: string | null) {
  adminToken = token;
}

export function getAdminToken(): string | null {
  return adminToken;
}

export function setStudentToken(token: string | null) {
  studentToken = token;
}

export function getStudentToken(): string | null {
  return studentToken;
}

export function setTeacherToken(token: string | null) {
  teacherToken = token;
}

export function getTeacherToken(): string | null {
  return teacherToken;
}

async function request<T>(
  url: string,
  options: RequestInit = {},
  token: string | null = null,
  loaderMeta?: RequestLoaderMeta,
): Promise<T> {
  const method = (options.method || 'GET').toUpperCase();
  const isMutation = method === 'POST' || method === 'PATCH' || method === 'PUT' || method === 'DELETE';
  const showLoader = isMutation && !loaderMeta?.silent;
  const inferred = showLoader ? actionLoader.infer(method, url) : null;
  const loaderId = showLoader
    ? actionLoader.start(loaderMeta?.actionLabel || inferred!.label, {
        detail: loaderMeta?.actionDetail || inferred!.detail,
        blocking: loaderMeta?.blocking ?? true,
      })
    : null;

  try {
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      'X-Requested-With': 'XMLHttpRequest',
      ...((options.headers as Record<string, string>) || {}),
    };
    if (token) {
      headers.Authorization = `Bearer ${token}`;
    }
    const res = await fetch(url, { credentials: 'same-origin', ...options, headers });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error((data as { error?: string }).error || `Request failed (${res.status})`);
    }
    return data as T;
  } finally {
    if (loaderId) {
      actionLoader.stop(loaderId);
    }
  }
}

export const publicApi = {
  get: <T>(url: string) => request<T>(url),
  post: <T>(url: string, body: unknown, meta?: RequestLoaderMeta) =>
    request<T>(url, { method: 'POST', body: JSON.stringify(body) }, null, meta),
};

export const adminApi = {
  get: <T>(url: string) => request<T>(url, {}, adminToken),
  post: <T>(url: string, body: unknown, meta?: RequestLoaderMeta) =>
    request<T>(url, { method: 'POST', body: JSON.stringify(body) }, adminToken, meta),
  patch: <T>(url: string, body: unknown, meta?: RequestLoaderMeta) =>
    request<T>(url, { method: 'PATCH', body: JSON.stringify(body) }, adminToken, meta),
  del: <T>(url: string, meta?: RequestLoaderMeta) =>
    request<T>(url, { method: 'DELETE' }, adminToken, meta),
};

export const studentApi = {
  get: <T>(url: string) => request<T>(url, {}, studentToken),
  post: <T>(url: string, body: unknown, meta?: RequestLoaderMeta) =>
    request<T>(url, { method: 'POST', body: JSON.stringify(body) }, studentToken, meta),
};

export const teacherApi = {
  get: <T>(url: string) => request<T>(url, {}, teacherToken),
  post: <T>(url: string, body: unknown, meta?: RequestLoaderMeta) =>
    request<T>(url, { method: 'POST', body: JSON.stringify(body) }, teacherToken, meta),
  patch: <T>(url: string, body: unknown, meta?: RequestLoaderMeta) =>
    request<T>(url, { method: 'PATCH', body: JSON.stringify(body) }, teacherToken, meta),
  del: <T>(url: string, meta?: RequestLoaderMeta) =>
    request<T>(url, { method: 'DELETE' }, teacherToken, meta),
};

export function getTokenForRole(role: 'admin' | 'teacher' | 'student'): string | null {
  if (role === 'admin') return adminToken;
  if (role === 'teacher') return teacherToken;
  return studentToken;
}

export function createClassroomApi(role: 'admin' | 'teacher' | 'student') {
  const token = () => getTokenForRole(role);
  const roleHeaders = { 'X-Portal-Role': role };
  return {
    get: <T>(url: string) => request<T>(url, { headers: roleHeaders }, token()),
    post: <T>(url: string, body: unknown, meta?: RequestLoaderMeta) =>
      request<T>(url, { method: 'POST', headers: roleHeaders, body: JSON.stringify(body) }, token(), meta),
    patch: <T>(url: string, body: unknown, meta?: RequestLoaderMeta) =>
      request<T>(url, { method: 'PATCH', headers: roleHeaders, body: JSON.stringify(body) }, token(), meta),
    del: <T>(url: string, meta?: RequestLoaderMeta) =>
      request<T>(url, { method: 'DELETE', headers: roleHeaders }, token(), meta),
  };
}

export async function downloadProtectedFile(
  url: string,
  fallbackFilename: string,
  role: 'admin' | 'student' | 'teacher',
): Promise<void> {
  const token = role === 'admin' ? adminToken : role === 'teacher' ? teacherToken : studentToken;
  const headers: Record<string, string> = {
    'X-Requested-With': 'XMLHttpRequest',
  };
  if (token) headers.Authorization = `Bearer ${token}`;
  const res = await fetch(url, { credentials: 'same-origin', headers });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error((err as { error?: string }).error || `Download failed (${res.status})`);
  }
  const blob = await res.blob();
  const disp = res.headers.get('content-disposition') || '';
  const match = disp.match(/filename="?([^"]+)"?/i);
  const filename = match?.[1] || fallbackFilename;
  const blobUrl = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = blobUrl;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(blobUrl), 1500);
}

export async function downloadProtectedPdf(
  url: string,
  fallbackFilename: string,
  role: 'admin' | 'student',
): Promise<void> {
  const token = role === 'admin' ? adminToken : studentToken;
  const headers: Record<string, string> = {
    'X-Requested-With': 'XMLHttpRequest',
  };
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }
  const res = await fetch(url, {
    credentials: 'same-origin',
    headers,
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error((err as { error?: string }).error || `Download failed (${res.status})`);
  }
  const blob = await res.blob();
  const disp = res.headers.get('content-disposition') || '';
  const match = disp.match(/filename="?([^"]+)"?/i);
  const filename = match?.[1] || fallbackFilename;
  const blobUrl = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = blobUrl;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(blobUrl), 1500);
}

export type RealtimeConnectionStatus = 'connecting' | 'connected' | 'reconnecting' | 'offline';

export function createRealtimeSocket(
  onMessage: (event: string, payload: unknown) => void,
  onStatus?: (status: RealtimeConnectionStatus) => void,
): () => void {
  const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  let ws: WebSocket | null = null;
  let closed = false;
  let hasConnectedOnce = false;
  let retryAttempt = 0;
  let retryTimer: number | null = null;
  let pingTimer: number | null = null;

  const stopPing = () => {
    if (pingTimer !== null) {
      window.clearInterval(pingTimer);
      pingTimer = null;
    }
  };

  const clearRetry = () => {
    if (retryTimer !== null) {
      window.clearTimeout(retryTimer);
      retryTimer = null;
    }
  };

  const scheduleReconnect = () => {
    if (closed) return;
    clearRetry();
    if (!navigator.onLine) {
      onStatus?.('offline');
      return;
    }
    onStatus?.('reconnecting');
    const delayMs = Math.min(10_000, 500 * Math.pow(2, retryAttempt));
    retryAttempt = Math.min(retryAttempt + 1, 6);
    retryTimer = window.setTimeout(connect, delayMs);
  };

  const connect = () => {
    if (closed) return;
    clearRetry();
    if (ws && (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING)) {
      return;
    }
    onStatus?.(hasConnectedOnce ? 'reconnecting' : 'connecting');
    try {
      ws = new WebSocket(`${proto}//${window.location.host}/ws`);
    } catch {
      scheduleReconnect();
      return;
    }

    ws.onopen = () => {
      const isReconnect = hasConnectedOnce;
      hasConnectedOnce = true;
      retryAttempt = 0;
      onStatus?.('connected');
      stopPing();
      pingTimer = window.setInterval(() => {
        if (ws?.readyState === WebSocket.OPEN) {
          ws.send(JSON.stringify({ event: 'ping' }));
        }
      }, 25_000);
      if (isReconnect) {
        onMessage('realtime:reconnected', { at: new Date().toISOString() });
      }
    };

    ws.onmessage = (e) => {
      try {
        const msg = JSON.parse(e.data) as { event: string; payload: unknown };
        if (!msg.event || msg.event === 'pong') return;
        onMessage(msg.event, msg.payload);
      } catch {
        // Ignore malformed frame
      }
    };

    ws.onerror = () => {
      // onclose handles retry
    };

    ws.onclose = () => {
      stopPing();
      ws = null;
      scheduleReconnect();
    };
  };

  const handleOnline = () => {
    retryAttempt = 0;
    connect();
  };

  const handleOffline = () => {
    onStatus?.('offline');
  };

  const handleVisibility = () => {
    if (document.visibilityState === 'visible') {
      if (!ws || ws.readyState !== WebSocket.OPEN) {
        retryAttempt = 0;
        connect();
      } else {
        // Quick catch-up sync when returning to a backgrounded tab
        onMessage('realtime:reconnected', { at: new Date().toISOString(), source: 'visibility' });
      }
    }
  };

  window.addEventListener('online', handleOnline);
  window.addEventListener('offline', handleOffline);
  document.addEventListener('visibilitychange', handleVisibility);

  connect();

  return () => {
    closed = true;
    clearRetry();
    stopPing();
    window.removeEventListener('online', handleOnline);
    window.removeEventListener('offline', handleOffline);
    document.removeEventListener('visibilitychange', handleVisibility);
    ws?.close();
    ws = null;
  };
}
