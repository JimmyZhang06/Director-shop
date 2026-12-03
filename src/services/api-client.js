export class ApiError extends Error {
  constructor(message, status, requestId) {
    super(message);
    this.status = status;
    this.requestId = requestId;
  }
}

export async function api(path, { method = 'GET', body, timeout = 15000, responseType = 'json', signal } = {}) {
  let response;
  const binary = body instanceof Blob;
  const deadline = AbortSignal.timeout(timeout);
  try {
    response = await fetch(`/api/v1${path}`, {
      method,
      credentials: 'same-origin',
      headers: body === undefined || binary ? {} : { 'Content-Type': 'application/json' },
      body: binary || body === undefined ? body : JSON.stringify(body),
      signal: signal && AbortSignal.any ? AbortSignal.any([signal, deadline]) : deadline,
    });
  } catch {
    throw new ApiError('连接服务失败，请稍后重试', 0);
  }
  if (response.status === 204) return null;
  if (response.ok && responseType === 'blob') return response.blob();
  const data = await response.json().catch(() => undefined);
  if (!response.ok || data === undefined) {
    throw new ApiError(data?.error?.message ?? '服务暂不可用', response.status,
      response.headers.get('X-Request-ID'));
  }
  return data;
}
