const DEFAULT_HEADERS: Record<string, string> = {
  'User-Agent':
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
  Accept: 'application/json, application/xml, text/xml, */*',
  'Accept-Language': 'en-US,en;q=0.9',
};

const DEFAULT_TIMEOUT_MS = 8000;

function headersForUrl(url: string): Record<string, string> {
  if (url.includes('api.nasdaq.com')) {
    return {
      ...DEFAULT_HEADERS,
      Origin: 'https://www.nasdaq.com',
      Referer: 'https://www.nasdaq.com/',
    };
  }
  return DEFAULT_HEADERS;
}

function resolveRequestUrl(url: string): {
  target: string;
  headers?: Record<string, string>;
} {
  const loc =
    typeof globalThis !== 'undefined' &&
    'window' in globalThis &&
    (
      globalThis as {
        window?: { location?: { hostname?: string; protocol?: string } };
      }
    ).window?.location;

  if (
    loc &&
    (loc.protocol === 'http:' || loc.protocol === 'https:') &&
    (loc.hostname === 'localhost' || loc.hostname === '127.0.0.1')
  ) {
    return {
      target: `/api/proxy?url=${encodeURIComponent(url)}`,
    };
  }

  return {
    target: url,
    headers: headersForUrl(url),
  };
}

async function fetchWithTimeout(
  url: string,
  timeoutMs = DEFAULT_TIMEOUT_MS
): Promise<Response> {
  const { target, headers } = resolveRequestUrl(url);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(target, {
      ...(headers ? { headers } : {}),
      signal: controller.signal,
    });
    if (!res.ok) {
      throw new Error(`HTTP ${res.status} for ${url}`);
    }
    return res;
  } finally {
    clearTimeout(timer);
  }
}

export async function httpGetJson<T>(
  url: string,
  timeoutMs = DEFAULT_TIMEOUT_MS
): Promise<T> {
  const res = await fetchWithTimeout(url, timeoutMs);
  return (await res.json()) as T;
}

export async function httpGetJsonWithRetry<T>(
  url: string,
  timeoutMs = DEFAULT_TIMEOUT_MS,
  retries = 1,
  backoffMs = 450
): Promise<T> {
  let lastErr: unknown;
  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      return await httpGetJson<T>(url, timeoutMs);
    } catch (err) {
      lastErr = err;
      if (attempt < retries) {
        await new Promise((r) => setTimeout(r, backoffMs * (attempt + 1)));
      }
    }
  }
  throw lastErr;
}

export async function httpGetText(
  url: string,
  timeoutMs = DEFAULT_TIMEOUT_MS
): Promise<string> {
  const res = await fetchWithTimeout(url, timeoutMs);
  return await res.text();
}
