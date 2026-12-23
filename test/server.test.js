import { tmpdir } from 'node:os';
import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { join } from 'node:path';

const ROOT = join(import.meta.dir, '..');
const PORT = 32_000 + Math.floor(Math.random() * 900);
const BASE = `http://127.0.0.1:${PORT}`;
let serverProcess;

class WsClient {
  constructor(url) {
    this.ws = new WebSocket(url);
    this.seq = 0;
    this.pending = new Map();
    this.events = [];
    this.eventWaiters = [];
    this.closed = false;
    this.ws.addEventListener('message', (event) => {
      let message;
      try {
        message = JSON.parse(event.data);
      } catch {
        return;
      }
      this.handle(message);
    });
    this.ws.addEventListener('close', () => {
      this.closed = true;
      for (const entry of this.pending.values()) {
        clearTimeout(entry.timer);
        entry.reject(new Error('socket closed'));
      }
      this.pending.clear();
      for (const waiter of this.eventWaiters.splice(0)) {
        clearTimeout(waiter.timer);
        waiter.reject(new Error('socket closed'));
      }
    });
  }

  open() {
    if (this.ws.readyState === WebSocket.OPEN) return Promise.resolve();
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('ws open timeout')), 3000);
      this.ws.addEventListener('open', () => {
        clearTimeout(timer);
        resolve();
      }, { once: true });
      this.ws.addEventListener('error', () => {
        clearTimeout(timer);
        reject(new Error('ws open error'));
      }, { once: true });
    });
  }

  handle(message) {
    if (message.type === 'ack' && message.id != null) {
      const entry = this.pending.get(message.id);
      if (!entry) return;
      clearTimeout(entry.timer);
      this.pending.delete(message.id);
      if (message.ok) entry.resolve(message);
      else {
        const error = new Error(message.error || 'request failed');
        error.code = message.code;
        entry.reject(error);
      }
      return;
    }
    for (const waiter of [...this.eventWaiters]) {
      if (waiter.type !== message.type) continue;
      if (waiter.predicate && !waiter.predicate(message)) continue;
      clearTimeout(waiter.timer);
      this.eventWaiters.splice(this.eventWaiters.indexOf(waiter), 1);
      waiter.resolve(message);
      return;
    }
    this.events.push(message);
  }

  request(type, payload = {}) {
    const id = ++this.seq;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`timeout: ${type}`));
      }, 3000);
      this.pending.set(id, { resolve, reject, timer });
      this.ws.send(JSON.stringify({ id, type, ...payload }));
    });
  }

  waitFor(type, predicate = null, timeoutMs = 3000) {
    const existingIndex = this.events.findIndex((message) => message.type === type && (!predicate || predicate(message)));
    if (existingIndex >= 0) {
      const [message] = this.events.splice(existingIndex, 1);
      return Promise.resolve(message);
    }
    return new Promise((resolve, reject) => {
      const waiter = { type, predicate, resolve, reject, timer: null };
      waiter.timer = setTimeout(() => {
        const index = this.eventWaiters.indexOf(waiter);
        if (index >= 0) this.eventWaiters.splice(index, 1);
        reject(new Error(`timeout waiting for ${type}`));
      }, timeoutMs);
      this.eventWaiters.push(waiter);
    });
  }

  close() {
    try {
      this.ws.close();
    } catch {
      // Already closed.
    }
  }
}

async function waitForHealth() {
  const deadline = Date.now() + 8000;
  while (Date.now() < deadline) {
    try {
      const response = await fetch(`${BASE}/healthz`);
      if (response.ok) return;
    } catch {
      // Server is still starting.
    }
    await Bun.sleep(120);
  }
  throw new Error('server did not start');
}

describe('Bun server and websocket room protocol', () => {
  beforeAll(async () => {
    serverProcess = Bun.spawn({
      cmd: ['bun', 'src/server.js'],
      cwd: ROOT,
      env: { ...process.env, PORT: String(PORT), HOST: '127.0.0.1',
      SITE_PASSWORD: '', PROFILE_DB: ':memory:', MEDIA_DIR: join(tmpdir(), 'kinoroom-test-media'), TRUST_PROXY: '1' },
      stdout: 'ignore',
      stderr: 'inherit',
    });
    await waitForHealth();
  });

  afterAll(() => {
    serverProcess?.kill();
  });

  test('serves lightweight assets, CSP and range requests', async () => {
    const index = await fetch(`${BASE}/`);
    expect(index.status).toBe(200);
    const html = await index.text();
    expect(html).toContain('KinoRoom');
    expect(index.headers.get('content-security-policy')).toContain("default-src 'self'");

    const app = await fetch(`${BASE}/js/setup.js`);
    expect(app.status).toBe(200);
    expect(app.headers.get('content-type')).toContain('javascript');
    expect((await app.text()).length).toBeGreaterThan(1_000);

    const compressed = await fetch(`${BASE}/js/setup.js`, { headers: { 'Accept-Encoding': 'gzip' } });
    expect(compressed.headers.get('content-encoding')).toBe('gzip');
    expect(compressed.headers.get('vary')).toContain('Accept-Encoding');
    expect((await compressed.text()).length).toBeGreaterThan(1_000);

    const video = await fetch(`${BASE}/media/demo.mp4`, { headers: { Range: 'bytes=0-99' } });
    expect(video.status).toBe(206);
    expect(video.headers.get('content-range')).toMatch(/^bytes 0-99\//);
    expect((await video.arrayBuffer()).byteLength).toBe(100);
  });

  test('creates a room, joins a friend, chats and syncs playback', async () => {
    const first = new WsClient(`ws://127.0.0.1:${PORT}/ws`);
    const second = new WsClient(`ws://127.0.0.1:${PORT}/ws`);
    await Promise.all([first.open(), second.open()]);

    const created = await first.request('room:create', {
      url: `${BASE}/media/demo.mp4`,
    });
    expect(created.ok).toBe(true);
    expect(created.roomId).toHaveLength(6);
    expect(typeof created.hostToken).toBe('string');
    expect(created.hostToken.length).toBeGreaterThan(20);
    expect(created.snapshot.hostToken).toBeUndefined();
    expect(created.snapshot.users).toHaveLength(1);
    expect(created.snapshot.users[0].name.length).toBeGreaterThan(1);
    expect(created.snapshot.users[0].avatar).toContain('-');
    expect(created.snapshot.queue).toHaveLength(1);

    const joined = await second.request('room:join', {
      roomId: created.roomId,
    });
    expect(joined.ok).toBe(true);
    expect(joined.snapshot.users).toHaveLength(2);
    expect(joined.snapshot.hostId).toBe(created.selfId);
    expect(joined.snapshot.users.every((user) => user.avatar.includes('-'))).toBe(true);

    const profileWait = second.waitFor(
      'room:users',
      (message) => message.users?.some((user) => user.id === created.selfId && user.name === 'Аня'),
    );
    const profile = await first.request('profile:update', { nickname: 'Аня', avatar: 'fox-amber' });
    expect(profile.profile.nickname).toBe('Аня');
    expect(profile.profile.avatar).toBe('fox-amber');
    await profileWait;

    const me = await fetch(`${BASE}/api/me`).then((response) => response.json());
    expect(me.profile.nickname).toBe('Аня');
    expect(me.profile.stats.roomsCreated).toBe(1);

    const chatWait = second.waitFor('chat:new', (message) => message.message?.text === 'Привет');
    await first.request('room:chat', { text: 'Привет' });
    const chat = await chatWait;
    expect(chat.message.name).toBe('Аня');
    expect(chat.message.avatar).toBe('fox-amber');

    const reactionWait = second.waitFor('reaction', (message) => message.reaction?.emoji === '🔥');
    await first.request('room:reaction', { emoji: '🔥' });
    const reaction = await reactionWait;
    expect(reaction.reaction.name).toBe('Аня');

    const playWait = second.waitFor(
      'room:playback',
      (message) => message.playback?.playing === true && message.playback?.position === 3,
    );
    await first.request('room:player', {
      action: { type: 'play', position: 3, duration: 12, rate: 1 },
    });
    const playback = await playWait;
    expect(playback.playback.playing).toBe(true);
    expect(playback.playback.position).toBe(3);

    let hostError;
    try {
      await second.request('room:player', { action: { type: 'pause', position: 4 } });
    } catch (error) {
      hostError = error;
    }
    expect(hostError?.code).toBe('not_host');

    const addedWait = second.waitFor('queue:snapshot', (message) => message.queue?.length === 2);
    await first.request('room:queue:add', { url: `${BASE}/media/demo.mp4?second=1` });
    const added = await addedWait;
    expect(added.queue).toHaveLength(2);

    const thirdWait = second.waitFor('queue:snapshot', (message) => message.queue?.length === 3);
    await first.request('room:queue:add', { url: `${BASE}/media/demo.mp4?third=1` });
    const three = await thirdWait;
    const thirdUid = three.queue[2].uid;

    const moveWait = second.waitFor('queue:snapshot', (message) => message.queue?.[1]?.uid === thirdUid);
    await first.request('room:queue:move', { itemId: thirdUid, toIndex: 1 });
    const moved = await moveWait;
    expect(moved.queue.map((item) => item.uid)).toEqual([added.queue[0].uid, thirdUid, added.queue[1].uid]);

    const nextQueueWait = second.waitFor('queue:snapshot', (message) => message.currentId === thirdUid);
    const nextPlaybackWait = second.waitFor(
      'room:playback',
      (message) => message.playback?.playing === false && message.playback?.position === 0,
    );
    await first.request('room:queue:step', { direction: 1 });
    const nextQueue = await nextQueueWait;
    expect(nextQueue.currentId).toBe(thirdUid);
    await nextPlaybackWait;

    // Only the right-most X-Forwarded-For hop may define identity.
    const plainProfile = await fetch(`${BASE}/api/me`).then((response) => response.json());
    const spoofed = await fetch(`${BASE}/api/me`, {
      headers: { 'x-forwarded-for': '203.0.113.5, 127.0.0.1' },
    }).then((response) => response.json());
    expect(spoofed.profile.nickname).toBe(plainProfile.profile.nickname);

    // Cross-site websocket upgrades are refused.
    const badUpgrade = await fetch(`${BASE}/ws`, {
      headers: { Origin: 'https://evil.example', Upgrade: 'websocket', Connection: 'Upgrade' },
    });
    expect(badUpgrade.status).toBe(403);

    const health = await fetch(`${BASE}/healthz`).then((response) => response.json());
    expect(health.ok).toBe(true);
    // /healthz must not leak room/user counters to anonymous callers.
    expect(health.rooms).toBeUndefined();

    first.close();
    second.close();
  });
});
