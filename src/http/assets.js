import { join } from 'node:path';

const ROOT = join(import.meta.dir, '../..');
const CACHE_COMPRESSED = process.env.NODE_ENV === 'production';
const compressionCache = new Map();

const CSP = [
  "default-src 'self'",
  "script-src 'self' https://www.youtube.com",
  "style-src 'self'",
  "img-src 'self' data: https:",
  "media-src 'self' https: blob:",
  "connect-src 'self' ws: wss:",
  "frame-src https://www.youtube.com",
  "font-src 'self'",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'self'",
  "frame-ancestors 'self'",
].join('; ');

const SECURITY_HEADERS = {
  'Content-Security-Policy': CSP,
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'X-Content-Type-Options': 'nosniff',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
  'Cross-Origin-Opener-Policy': 'same-origin-allow-popups',
  ...((process.env.PUBLIC_URL || '').startsWith('https:') ? { 'Strict-Transport-Security': 'max-age=31536000' } : {}),
};

const ASSETS = {
  '/': { path: join(ROOT, 'public/index.html'), type: 'text/html; charset=utf-8', cache: 'no-cache' },
  '/index.html': { path: join(ROOT, 'public/index.html'), type: 'text/html; charset=utf-8', cache: 'no-cache' },
  '/styles.css': { path: join(ROOT, 'public/styles.css'), type: 'text/css; charset=utf-8', cache: 'public, max-age=300' },
  '/shared/providers.js': { path: join(ROOT, 'shared/providers.js'), type: 'text/javascript; charset=utf-8', cache: 'public, max-age=600' },
  '/shared/avatars.js': { path: join(ROOT, 'shared/avatars.js'), type: 'text/javascript; charset=utf-8', cache: 'public, max-age=600' },
  '/shared/reactions.js': { path: join(ROOT, 'shared/reactions.js'), type: 'text/javascript; charset=utf-8', cache: 'public, max-age=600' },
  '/fonts/manrope-cyrillic-wght-normal.woff2': { path: join(ROOT, 'public/fonts/manrope-cyrillic-wght-normal.woff2'), type: 'font/woff2', cache: 'public, max-age=86400' },
  '/fonts/manrope-latin-wght-normal.woff2': { path: join(ROOT, 'public/fonts/manrope-latin-wght-normal.woff2'), type: 'font/woff2', cache: 'public, max-age=86400' },
  '/vendor/hls.light.min.js': { path: join(ROOT, 'public/vendor/hls.light.min.js'), type: 'text/javascript; charset=utf-8', cache: 'public, max-age=86400' },
  '/favicon.svg': { path: join(ROOT, 'public/favicon.svg'), type: 'image/svg+xml', cache: 'public, max-age=86400' },
  '/manifest.webmanifest': { path: join(ROOT, 'public/manifest.webmanifest'), type: 'application/manifest+json', cache: 'public, max-age=86400' },
  '/media/demo.mp4': { path: join(ROOT, 'public/media/demo.mp4'), type: 'video/mp4', cache: 'public, max-age=86400', ranges: true },
};

// Client modules import each other, so they must never be a mix of old and new.
for (const file of new Bun.Glob('**/*.js').scanSync(join(ROOT, 'public/js'))) {
  ASSETS[`/js/${file}`] = { path: join(ROOT, 'public/js', file), type: 'text/javascript; charset=utf-8', cache: 'no-cache' };
}

export function withSecurity(headers = {}) {
  return { ...SECURITY_HEADERS, ...headers };
}

export function json(data, status = 200) {
  return Response.json(data, { status, headers: withSecurity({ 'Cache-Control': 'no-store' }) });
}

export function isCompressible(asset) {
  return /^(text\/|application\/(javascript|manifest\+json)|image\/svg\+xml)/.test(asset.type);
}

export async function serveAsset(req, asset) {
  const file = Bun.file(asset.path);
  if (!(await file.exists())) return new Response('Not found', { status: 404 });
  const headers = withSecurity({
    'Content-Type': asset.type,
    'Cache-Control': asset.cache || 'public, max-age=300',
    'X-Content-Type-Options': 'nosniff',
  });

  if (!asset.ranges && isCompressible(asset)) {
    headers.Vary = 'Accept-Encoding';
    if (/\bgzip\b/.test(req.headers.get('accept-encoding') || '')) {
      let cached = CACHE_COMPRESSED ? compressionCache.get(asset.path) : null;
      if (!cached) {
        cached = Bun.gzipSync(await file.text());
        if (CACHE_COMPRESSED) compressionCache.set(asset.path, cached);
      }
      headers['Content-Encoding'] = 'gzip';
      headers['Content-Length'] = String(cached.byteLength);
      return new Response(req.method === 'HEAD' ? null : cached, { headers });
    }
  }

  if (asset.ranges) {
    headers['Accept-Ranges'] = 'bytes';
    const size = file.size;
    const range = req.headers.get('range');
    if (range) {
      const match = /^bytes=(\d*)-(\d*)$/.exec(range);
      if (match) {
        let start = match[1] ? Number(match[1]) : 0;
        let end = match[2] ? Number(match[2]) : size - 1;
        if (!match[1] && match[2]) {
          start = Math.max(0, size - Number(match[2]));
          end = size - 1;
        }
        start = Math.max(0, Math.min(start, size - 1));
        end = Math.max(start, Math.min(end, size - 1));
        headers['Content-Range'] = `bytes ${start}-${end}/${size}`;
        headers['Content-Length'] = String(end - start + 1);
        const body = req.method === 'HEAD' ? null : file.slice(start, end + 1);
        return new Response(body, { status: 206, headers });
      }
    }
    headers['Content-Length'] = String(size);
  }

  const body = req.method === 'HEAD' ? null : file;
  return new Response(body, { headers });
}

export { ASSETS };
