/**
 * Minimal same-origin API client for P0.1. The SPA never calls another origin:
 * Vite (development) and Caddy (Compose) forward /api to the API process.
 */
export interface HttpResult {
  status: number;
  body: unknown;
}

export async function getJson(path: string, timeoutMs = 5000): Promise<HttpResult> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(path, {
      headers: { accept: 'application/json' },
      signal: controller.signal,
      cache: 'no-store',
    });
    let body: unknown = null;
    try {
      body = await res.json();
    } catch {
      body = null;
    }
    return { status: res.status, body };
  } catch {
    // Network failure or timeout: reported as status 0 (unreachable).
    return { status: 0, body: null };
  } finally {
    clearTimeout(timer);
  }
}
