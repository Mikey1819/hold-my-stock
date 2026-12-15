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

const server = http.createServer(async (req, res) => {
  try {
    const reqUrl = new URL(req.url || '/', `http://127.0.0.1:${PORT}`);

    // Localhost CORS proxy for Yahoo Finance & Nasdaq public endpoints only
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

      const upstream = await fetch(targetUrl.toString(), {
        headers: {
          'User-Agent':
            'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
          Accept: 'application/json, application/xml, text/xml, */*',
        },
      });
      const buf = Buffer.from(await upstream.arrayBuffer());
      res.writeHead(upstream.status, {
        'Content-Type':
          upstream.headers.get('content-type') || 'application/octet-stream',
        'Cache-Control': 'public, max-age=30',
      });
      res.end(buf);
      return;
    }

    // Serve static Expo web bundle from dist-web/
    const safePath = path
      .normalize(decodeURIComponent(reqUrl.pathname))
      .replace(/^(\.\.[/\\])+/, '');
    let filePath = path.join(DIST_DIR, safePath === '/' ? 'index.html' : safePath);

    if (!filePath.startsWith(DIST_DIR)) {
      res.writeHead(403);
      res.end('Forbidden');
      return;
    }

    if (!fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
      // Expo Router SPA fallback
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
