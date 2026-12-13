/**
 * API client for the admin dashboard.
 * - Access token lives only in memory.
 * - Refresh token lives in sessionStorage (cleared when the browser tab session ends).
 * - A 401 triggers one shared refresh, then the request is retried once.
 */
const REFRESH_KEY = 'nakhla.admin.refresh';

let accessToken: string | null = null;
let refreshing: Promise<boolean> | null = null;
let onSignedOut: (() => void) | null = null;

export class ApiError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
    public details?: unknown,
  ) {
    super(message);
  }
}

export function setSession(access: string, refresh: string) {
  accessToken = access;
  sessionStorage.setItem(REFRESH_KEY, refresh);
}
export function clearSession() {
  accessToken = null;
  sessionStorage.removeItem(REFRESH_KEY);
}
export const hasRefreshToken = () => !!sessionStorage.getItem(REFRESH_KEY);
export const getRefreshToken = () => sessionStorage.getItem(REFRESH_KEY);
export function onSessionEnded(cb: () => void) {
  onSignedOut = cb;
}

async function doRefresh(): Promise<boolean> {
  const rt = sessionStorage.getItem(REFRESH_KEY);
  if (!rt) return false;
  try {
    const res = await fetch('/api/admin/auth/refresh', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ refreshToken: rt }) });
    if (!res.ok) return false;
    const body = await res.json();
    setSession(body.accessToken, body.refreshToken);
    return true;
  } catch {
    return false;
  }
}

export function refreshSession(): Promise<boolean> {
  if (!refreshing) refreshing = doRefresh().finally(() => (refreshing = null));
  return refreshing;
}

type Method = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';

async function raw(method: Method, path: string, body?: unknown, retry = true): Promise<Response> {
  const headers: Record<string, string> = {};
  if (accessToken) headers.authorization = `Bearer ${accessToken}`;
  let payload: BodyInit | undefined;
  if (body instanceof FormData) payload = body;
  else if (body !== undefined) {
    headers['content-type'] = 'application/json';
    payload = JSON.stringify(body);
  }
  const res = await fetch(`/api/admin${path}`, { method, headers, body: payload });
  if (res.status === 401 && retry && !path.startsWith('/auth/')) {
    if (await refreshSession()) return raw(method, path, body, false);
    clearSession();
    onSignedOut?.();
  }
  return res;
}

async function parse<T>(res: Response): Promise<T> {
  if (res.status === 204) return undefined as T;
  const text = await res.text();
  const data = text ? JSON.parse(text) : undefined;
  if (!res.ok) {
    throw new ApiError(res.status, data?.code ?? 'ERROR', data?.message ?? `Request failed (${res.status})`, data?.details);
  }
  return data as T;
}

export const api = {
  get: <T>(path: string, query?: Record<string, unknown>) => raw('GET', path + qs(query)).then(parse<T>),
  post: <T>(path: string, body?: unknown) => raw('POST', path, body ?? {}).then(parse<T>),
  put: <T>(path: string, body?: unknown) => raw('PUT', path, body ?? {}).then(parse<T>),
  patch: <T>(path: string, body?: unknown) => raw('PATCH', path, body ?? {}).then(parse<T>),
  del: <T>(path: string, query?: Record<string, unknown>) => raw('DELETE', path + qs(query)).then(parse<T>),
  upload: <T>(path: string, files: File[], field = 'file') => {
    const fd = new FormData();
    files.forEach((f) => fd.append(field, f, f.name));
    return raw('POST', path, fd).then(parse<T>);
  },
  /** Authenticated download (CSV, XLSX, PDF) saved through the browser. */
  download: async (path: string, query?: Record<string, unknown>, fallbackName = 'download') => {
    const res = await raw('GET', path + qs(query));
    if (!res.ok) await parse(res);
    const blob = await res.blob();
    const cd = res.headers.get('content-disposition') ?? '';
    const name = /filename="?([^";]+)"?/.exec(cd)?.[1] ?? fallbackName;
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 2000);
  },
  /** Opens an authenticated PDF in a new tab. */
  openPdf: async (path: string) => {
    const win = window.open('', '_blank');
    const res = await raw('GET', path);
    if (!res.ok) {
      win?.close();
      await parse(res);
    }
    const url = URL.createObjectURL(await res.blob());
    if (win) win.location.href = url;
  },
};

export function qs(query?: Record<string, unknown>) {
  if (!query) return '';
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(query)) {
    if (v === undefined || v === null || v === '') continue;
    p.set(k, String(v));
  }
  const s = p.toString();
  return s ? `?${s}` : '';
}

export function errorMessage(e: unknown) {
  if (e instanceof ApiError) return e.message;
  if (e instanceof Error) return e.message;
  return 'Something went wrong';
}
