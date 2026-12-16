import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DIST_DIR = path.resolve(__dirname, '..', 'dist-web');
const PORT = Number.parseInt(process.env.PORT || '8090', 10);

const ALLOWED_PROXY_HOSTS = new Set([
  'query1.finance.yahoo.com',
  'query2.finance.yahoo.com',
  'feeds.finance.yahoo.com',
  'api.nasdaq.com',
  'webapi.moomoo.com',
]);

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.ttf': 'font/ttf',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.map': 'application/json',
};

const PROXY_CACHE_TTL_MS = 60 * 1000;
const proxyCache = new Map();

// Serialize api.nasdaq.com calls to avoid Akamai burst throttling
let nasdaqChain = Promise.resolve();
function runForHost(hostname, fn) {
  if (hostname !== 'api.nasdaq.com') return fn();
  const next = nasdaqChain.then(async () => {
    const out = await fn();
    await new Promise((r) => setTimeout(r, 120));
    return out;
  });
  nasdaqChain = next.catch(() => {});
  return next;
}

const server = http.createServer(async (req, res) => {
  try {
    const reqUrl = new URL(req.url || '/', `http://127.0.0.1:${PORT}`);

    if (reqUrl.pathname === '/api/proxy') {
      const targetRaw = reqUrl.searchParams.get('url');
      if (!targetRaw) {
        res.writeHead(400, { 'Content-Type': 'text/plain' });
        res.end('Missing url param');
        return;
      }

      let targetUrl;
      try {
        targetUrl = new URL(targetRaw);
      } catch {
        res.writeHead(400, { 'Content-Type': 'text/plain' });
        res.end('Invalid url');
        return;
      }

      if (
        targetUrl.protocol !== 'https:' ||
        !ALLOWED_PROXY_HOSTS.has(targetUrl.hostname)
      ) {
        res.writeHead(403, { 'Content-Type': 'text/plain' });
        res.end('Host not allowed');
        return;
      }

      const method = (req.method || 'GET').toUpperCase();
      const isMoomoo = targetUrl.hostname === 'webapi.moomoo.com';
      const canCache = method === 'GET' && !isMoomoo;

      const cacheKey = targetUrl.toString();
      const cached = canCache ? proxyCache.get(cacheKey) : null;
      if (cached && Date.now() - cached.fetchedAt < PROXY_CACHE_TTL_MS) {
        res.writeHead(cached.status, {
          'Content-Type': cached.contentType,
          'Cache-Control': 'public, max-age=30',
        });
        res.end(cached.body);
        return;
      }

      // Read optional request body for POST/PUT OAuth or API calls
      let reqBodyBuf = null;
      if (method !== 'GET' && method !== 'HEAD') {
        const chunks = [];
        for await (const chunk of req) {
          chunks.push(chunk);
        }
        reqBodyBuf = Buffer.concat(chunks);
      }

      try {
        const result = await runForHost(targetUrl.hostname, async () => {
          const isNasdaq = targetUrl.hostname === 'api.nasdaq.com';
          const upstreamHeaders = {
            'User-Agent':
              'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
            Accept: 'application/json, application/xml, text/xml, */*',
            'Accept-Language': 'en-US,en;q=0.9',
            ...(req.headers['content-type']
              ? { 'Content-Type': String(req.headers['content-type']) }
              : {}),
            ...(req.headers.authorization
              ? { Authorization: String(req.headers.authorization) }
              : {}),
            ...(isNasdaq
              ? {
                  Origin: 'https://www.nasdaq.com',
                  Referer: 'https://www.nasdaq.com/',
                }
              : {}),
          };

          let lastErr;
          for (let attempt = 0; attempt <= (isNasdaq ? 1 : 0); attempt++) {
            try {
              const upstream = await fetch(cacheKey, {
                method,
                headers: upstreamHeaders,
                body: reqBodyBuf && reqBodyBuf.length > 0 ? reqBodyBuf : undefined,
                signal: AbortSignal.timeout(isMoomoo ? 12000 : 7000),
              });
              const body = Buffer.from(await upstream.arrayBuffer());
              const contentType =
                upstream.headers.get('content-type') || 'application/octet-stream';
              return { status: upstream.status, contentType, body };
            } catch (err) {
              lastErr = err;
              if (attempt === 0 && isNasdaq) {
                await new Promise((r) => setTimeout(r, 400));
              }
            }
          }
          throw lastErr;
        });

        if (canCache && result.status >= 200 && result.status < 300) {
          proxyCache.set(cacheKey, { ...result, fetchedAt: Date.now() });
        }

        res.writeHead(result.status, {
          'Content-Type': result.contentType,
          'Cache-Control': canCache ? 'public, max-age=30' : 'no-store',
        });
        res.end(result.body);
      } catch (err) {
        res.writeHead(504, { 'Content-Type': 'text/plain' });
        res.end(err instanceof Error ? err.message : 'Upstream timeout');
      }
      return;
    }

    const safePath = path
      .normalize(decodeURIComponent(reqUrl.pathname))
      .replace(/^(\.\.[/\\])+/, '');
    let filePath = path.join(
      DIST_DIR,
      safePath === '/' ? 'index.html' : safePath
    );

    if (!filePath.startsWith(DIST_DIR)) {
      res.writeHead(403);
      res.end('Forbidden');
      return;
    }

    if (!fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
      filePath = path.join(DIST_DIR, 'index.html');
    }

    if (!fs.existsSync(filePath)) {
      res.writeHead(500, { 'Content-Type': 'text/plain' });
      res.end('dist-web not built yet. Run: npm run preview:build');
      return;
    }

    const ext = path.extname(filePath).toLowerCase();
    res.writeHead(200, {
      'Content-Type': MIME_TYPES[ext] || 'application/octet-stream',
      'Cache-Control': ext === '.html' ? 'no-cache' : 'public, max-age=3600',
    });
    fs.createReadStream(filePath).pipe(res);
  } catch (err) {
    res.writeHead(500, { 'Content-Type': 'text/plain' });
    res.end(err instanceof Error ? err.message : 'Server error');
  }
});

server.listen(PORT, '127.0.0.1', () => {
  console.log(`HoldMyStock preview ready at http://localhost:${PORT}`);
});
