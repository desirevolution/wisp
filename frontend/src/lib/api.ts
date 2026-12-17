type ErrorKind = 'abort' | 'network' | 'timeout' | 'auth' | 'http' | 'invalid-response';

export class ApiError extends Error {
  readonly kind: ErrorKind;
  readonly status: number;
  readonly body: unknown;

  constructor(kind: ErrorKind, message: string, status = 0, body: unknown = null) {
    super(message);
    this.name = 'ApiError';
    this.kind = kind;
    this.status = status;
    this.body = body;
  }
}

export function isTransientApiError(e: unknown) {
  return (
    e instanceof ApiError &&
    (e.kind === 'timeout' ||
      e.kind === 'network' ||
      (e.kind === 'http' && [408, 500, 502, 503, 504].includes(e.status)))
  );
}

interface Options extends RequestInit {
  timeoutMs?: number;
  // Pass false when the caller owns the retry budget (e.g. reconciliation).
  retry?: boolean;
}

function cancellation(signal: AbortSignal) {
  return signal.reason?.name === 'TimeoutError'
    ? new ApiError('timeout', 'Request timed out.')
    : new ApiError('abort', 'Request cancelled.');
}

async function readJson(response: Response): Promise<unknown> {
  const { status } = response;
  const html = response.headers?.get('content-type')?.toLowerCase().includes('text/html');
  if (status === 401 || (html && (response.ok || response.redirected))) {
    throw new ApiError('auth', 'Your session may have expired. Please sign in again.', status);
  }
  if (status === 204) return null;
  let body: unknown;
  try {
    body = await response.json();
  } catch (error) {
    if (error instanceof TypeError) throw error;
    if (response.ok) throw new ApiError('invalid-response', 'Expected a JSON response.', status);
    body = null;
  }
  if (!response.ok) {
    const message =
      body && typeof body === 'object' && 'error' in body && typeof body.error === 'string'
        ? body.error
        : `Request failed (${status})`;
    throw new ApiError('http', message, status, body);
  }
  return body;
}

function pause(signal?: AbortSignal | null) {
  return new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', abort);
      resolve();
    }, 200);
    function abort() {
      clearTimeout(timer);
      if (signal) reject(cancellation(signal));
    }
    signal?.addEventListener('abort', abort, { once: true });
  });
}

export function messageContextPath(chat: string, id: string) {
  return `/api/chats/${encodeURIComponent(chat)}/messages/${encodeURIComponent(id)}/context`;
}

export async function apiJson<T = unknown>(url: string, options: Options = {}): Promise<T> {
  const { signal: caller, timeoutMs = 90000, retry = true, ...init } = options;
  const canRetry =
    retry &&
    (init.method ?? 'GET').toUpperCase() === 'GET' &&
    !/^\/api\/(search|chat-options)(\?|$)/.test(url);
  for (let attempt = 0; ; attempt++) {
    const deadline = AbortSignal.timeout(timeoutMs);
    const signal = caller ? AbortSignal.any([caller, deadline]) : deadline;
    try {
      signal.throwIfAborted();
      const response = await fetch(url, { ...init, signal });
      const data = await readJson(response);
      signal.throwIfAborted();
      return data as T;
    } catch (cause) {
      if (caller?.aborted) throw cancellation(caller);
      const error = signal.aborted
        ? cancellation(signal)
        : cause instanceof ApiError
          ? cause
          : new ApiError('network', 'Network request failed.');
      if (!canRetry || attempt > 0 || !isTransientApiError(error)) throw error;
      await pause(caller);
    }
  }
}
