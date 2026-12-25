let memoryToken: string | null = null;

export function setAuthToken(token: string | null): void {
  memoryToken = token;
}

export function getAuthToken(): string | null {
  return memoryToken;
}

export class ApiError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

export async function apiRequest<T>(
  path: string,
  options: RequestInit = {},
): Promise<T> {
  const headers = new Headers(options.headers);
  if (memoryToken) {
    headers.set('Authorization', `Bearer ${memoryToken}`);
  }
  if (!headers.has('X-Requested-With')) {
    headers.set('X-Requested-With', 'AgenciaDigitalIA');
  }
  if (typeof options.body === 'string' && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }

  const response = await fetch(path, {
    ...options,
    headers,
    credentials: 'same-origin',
  });
  let payload: unknown = null;
  const contentType = response.headers.get('content-type') || '';
  if (contentType.includes('application/json')) {
    payload = await response.json();
  } else {
    const text = await response.text();
    payload = text ? { message: text } : null;
  }

  if (!response.ok) {
    let msg = `Falha na requisição (HTTP ${response.status}).`;
    if (payload && typeof payload === 'object') {
      const obj = payload as {
        error?: unknown;
        message?: unknown;
        job?: { error_message?: unknown; progress_message?: unknown };
      };
      if (typeof obj.error === 'string' && obj.error.trim()) {
        msg = obj.error;
      } else if (typeof obj.job?.error_message === 'string' && obj.job.error_message.trim()) {
        msg = obj.job.error_message;
      } else if (typeof obj.message === 'string' && obj.message.trim()) {
        msg = obj.message.slice(0, 260);
      }
    }
    throw new ApiError(msg, response.status);
  }
  return payload as T;
}
