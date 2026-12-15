const DEFAULT_HEADERS = {
  'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
  Accept: 'application/json, application/xml, text/xml, */*',
};

/**
 * Resolves external Yahoo/Nasdaq URLs:
 * - On native Android/iOS (and Node scripts): hits the public URL directly.
 * - On localhost web preview: routes through /api/proxy so browser CORS doesn't
 *   block live quotes, historical prices, news, or upcoming events.
 */
function resolveRequestUrl(url: string): { target: string; headers?: Record<string, string> } {
  const loc =
    typeof globalThis !== 'undefined' &&
    'window' in globalThis &&
    (globalThis as { window?: { location?: { hostname?: string; protocol?: string } } }).window
      ?.location;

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
    headers: DEFAULT_HEADERS,
  };
}

export async function httpGetJson<T>(url: string): Promise<T> {
  const { target, headers } = resolveRequestUrl(url);
  const res = await fetch(target, headers ? { headers } : undefined);
  if (!res.ok) {
    throw new Error(`HTTP ${res.status} for ${url}`);
  }
  return (await res.json()) as T;
}

export async function httpGetText(url: string): Promise<string> {
  const { target, headers } = resolveRequestUrl(url);
  const res = await fetch(target, headers ? { headers } : undefined);
  if (!res.ok) {
    throw new Error(`HTTP ${res.status} for ${url}`);
  }
  return await res.text();
}
