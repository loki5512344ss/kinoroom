import { media, profileStore, store } from './context.js';
import { clientIp, getSponsorSegments, sameOrigin } from './http/api.js';
import { ASSETS, json, serveAsset, withSecurity } from './http/assets.js';
import { guard } from './http/auth.js';
import { actionHandlers } from './ws/actions.js';
import { cleanupSocket } from './ws/lifecycle.js';
import { memberHandlers } from './ws/members.js';
import { canConnect, closed, flooding, opened } from './ws/limits.js';
import { fail, send, setServer } from './ws/publish.js';
import { RoomError } from './rooms/store.js';

const PORT = Number(process.env.PORT || 3000);
const HOST = process.env.HOST || '0.0.0.0';
// The address friends open, e.g. https://watch.example.com behind a proxy.
const PUBLIC_URL = (process.env.PUBLIC_URL || '').replace(/\/+$/, '');
const MAX_MESSAGE_BYTES = 16 * 1024;
const handlers = { ...memberHandlers, ...actionHandlers };

let sponsorHits = 0;
setInterval(() => {
  sponsorHits = 0;
}, 1000).unref?.();

media.clear();
setInterval(() => media.sweep(store.neededUrls()), 5000).unref?.();

const server = Bun.serve({
  port: PORT,
  hostname: HOST,
  idleTimeout: 120,
  // The only body ever read is the password form.
  maxRequestBodySize: 4096,
  async fetch(req, srv) {
    const url = new URL(req.url);

    const denied = await guard(req, url, clientIp(req, srv));
    if (denied) return denied;

    if (url.pathname === '/ws') {
      if (!sameOrigin(req)) {
        return new Response('Bad origin', { status: 403, headers: withSecurity() });
      }
      if (!canConnect(clientIp(req, srv))) {
        return new Response('Too many connections', { status: 429, headers: withSecurity() });
      }
      const ok = srv.upgrade(req, {
        data: {
          id: crypto.randomUUID(),
          ip: clientIp(req, srv),
          roomId: null,
          profile: null,
          ipHash: null,
          connectedAt: Date.now(),
          lastCreateAt: 0,
          lastProfileAt: 0,
          lastQueueAt: 0,
          lastSyncAt: 0,
          joinWindow: [],
        },
      });
      if (ok) return undefined;
      return new Response('WebSocket upgrade failed', { status: 400 });
    }

    if (req.method !== 'GET' && req.method !== 'HEAD') {
      return new Response('Method not allowed', { status: 405, headers: withSecurity() });
    }

    if (url.pathname === '/api/me') {
      const profile = profileStore.resolve(clientIp(req, srv)).profile;
      return json({ profile });
    }

    if (url.pathname === '/api/config') {
      return json({ publicUrl: PUBLIC_URL });
    }

    if (url.pathname === '/healthz') {
      return json({ ok: true });
    }

    if (url.pathname === '/api/sponsor') {
      if (++sponsorHits > 30) {
        return json({ error: 'rate_limited' }, 429);
      }
      const videoId = url.searchParams.get('videoId') || '';
      if (!/^[A-Za-z0-9_-]{11}$/.test(videoId)) {
        return json({ error: 'bad_video_id' }, 400);
      }
      const segments = await getSponsorSegments(videoId);
      return Response.json(segments, {
        headers: withSecurity({ 'Cache-Control': 'public, max-age=600' }),
      });
    }

    if (url.pathname === '/api/rooms') {
      return json(store.activeRooms());
    }

    if (url.pathname === '/api/media') {
      const status = media.status(url.searchParams.get('url') || '');
      return status ? json(status) : json({ error: 'unknown_video' }, 404);
    }

    if (url.pathname.startsWith('/media/hls/')) {
      const path = media.filePath(url.pathname.slice('/media/hls/'.length));
      if (path) {
        // The playlist grows while the video downloads; segments never change.
        const playlist = path.endsWith('.m3u8');
        return serveAsset(req, {
          path,
          type: playlist ? 'application/vnd.apple.mpegurl' : 'video/mp4',
          cache: playlist ? 'no-store' : 'private, max-age=3600',
        });
      }
    }

    const asset = ASSETS[url.pathname];
    if (asset) return serveAsset(req, asset);

    return new Response('Not found', {
      status: 404,
      headers: withSecurity({ 'Content-Type': 'text/plain; charset=utf-8' }),
    });
  },
  websocket: {
    maxPayloadLength: 32 * 1024,
    open(ws) {
      opened(ws.data.ip);
      ws.subscribe(`user:${ws.data.id}`);
      if (!ws.data.profile) {
        const resolved = profileStore.resolve(ws.data.ip);
        ws.data.profile = resolved.profile;
        ws.data.ipHash = resolved.hash;
      }
      send(ws, { type: 'hello', selfId: ws.data.id, profile: ws.data.profile, serverNow: Date.now() });
    },
    async message(ws, raw) {
      if (raw.length > MAX_MESSAGE_BYTES) {
        send(ws, { type: 'error', code: 'message_too_large', error: 'Слишком большое сообщение.' });
        return;
      }
      if (flooding(ws.data)) return;
      let message;
      try {
        message = JSON.parse(typeof raw === 'string' ? raw : raw.toString());
      } catch {
        send(ws, { type: 'error', code: 'bad_json', error: 'Некорректный запрос.' });
        return;
      }
      if (!message || typeof message.type !== 'string') return;
      try {
        const handler = Object.hasOwn(handlers, message.type) ? handlers[message.type] : null;
        if (!handler) throw new RoomError('bad_type', 'Неизвестный тип запроса.');
        await handler(ws, message);
      } catch (error) {
        fail(ws, message, error);
      }
    },
    close(ws) {
      closed(ws.data.ip);
      cleanupSocket(ws, true);
    },
  },
});

setServer(server);

setInterval(() => {
  store.prune();
  profileStore.prune();
}, 60_000).unref?.();

console.log(`KinoRoom: ${PUBLIC_URL || `http://localhost:${PORT}`}`);
console.log('Bun runtime, no framework, no database. Rooms live in memory.');

process.on('SIGINT', () => {
  media.stop();
  server.stop(true);
  process.exit(0);
});
process.on('SIGTERM', () => {
  media.stop();
  server.stop(true);
  process.exit(0);
});
