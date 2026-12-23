// Measures page weight, server speed and memory. Starts its own server.
// Usage: bun scripts/bench.js [video-url]
import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';

const ROOT = join(import.meta.dir, '..');
const PORT = 4600 + Math.floor(Math.random() * 300);
const BASE = `http://127.0.0.1:${PORT}`;
const VIEWERS = 25;
const videoUrl = process.argv[2];
const scratch = mkdtempSync(join(tmpdir(), 'kinoroom-bench-'));
const kb = (bytes) => `${(bytes / 1024).toFixed(1)} KB`;
const mb = (bytes) => `${(bytes / 1024 ** 2).toFixed(0)} MB`;

function processes() {
  const table = new Map();
  for (const pid of readdirSync('/proc').filter((name) => /^\d+$/.test(name))) {
    try {
      const fields = readFileSync(`/proc/${pid}/stat`, 'utf8').split(') ').pop().split(' ');
      const status = readFileSync(`/proc/${pid}/status`, 'utf8');
      table.set(Number(pid), {
        parent: Number(fields[1]),
        ticks: Number(fields[11]) + Number(fields[12]),
        rss: Number(/VmRSS:\s+(\d+)/.exec(status)?.[1] || 0) * 1024,
      });
    } catch {
      // The process has just exited.
    }
  }
  return table;
}

// Memory of the server together with yt-dlp and ffmpeg, plus CPU ticks per process.
function sample(rootPid, ticks) {
  const table = processes();
  let rss = 0;
  for (const [pid, info] of table) {
    let parent = pid;
    while (parent && parent !== rootPid) parent = table.get(parent)?.parent;
    if (parent !== rootPid) continue;
    rss += info.rss;
    ticks.set(pid, info.ticks);
  }
  return rss;
}

async function throughput(path, seconds = 3, parallel = 50) {
  const end = Date.now() + seconds * 1000;
  let count = 0;
  await Promise.all(Array.from({ length: parallel }, async () => {
    while (Date.now() < end) {
      await (await fetch(BASE + path, { headers: { 'Accept-Encoding': 'gzip' } })).arrayBuffer();
      count += 1;
    }
  }));
  return Math.round(count / seconds);
}

function client() {
  return new Promise((resolve) => {
    const ws = new WebSocket(`ws://127.0.0.1:${PORT}/ws`);
    const waiting = new Map();
    let id = 0;
    const self = {
      onChat: null,
      close: () => ws.close(),
      send: (type, payload) => new Promise((done) => {
        waiting.set(++id, done);
        ws.send(JSON.stringify({ id, type, ...payload }));
      }),
    };
    ws.onmessage = (event) => {
      const message = JSON.parse(event.data);
      if (message.type === 'hello') resolve(self);
      else if (message.type === 'ack') waiting.get(message.id)?.(message);
      else if (message.type === 'chat:new' && !message.message.system) self.onChat?.();
    };
  });
}

function pageWeight() {
  const scripts = [...new Bun.Glob('**/*.js').scanSync(join(ROOT, 'public/js'))].map((file) => `public/js/${file}`);
  const shared = [...new Bun.Glob('*.js').scanSync(join(ROOT, 'shared'))].map((file) => `shared/${file}`);
  const text = ['public/index.html', 'public/styles.css', ...scripts, ...shared];
  const gzip = text.reduce((sum, file) => sum + gzipSync(readFileSync(join(ROOT, file))).length, 0);
  const fonts = [...new Bun.Glob('*.woff2').scanSync(join(ROOT, 'public/fonts'))]
    .reduce((sum, file) => sum + Bun.file(join(ROOT, 'public/fonts', file)).size, 0);
  const hls = gzipSync(readFileSync(join(ROOT, 'public/vendor/hls.light.min.js'))).length;
  console.log(`page: ${text.length} text files, ${kb(gzip)} gzip; fonts ${kb(fonts)}; hls.js on demand ${kb(hls)} gzip`);
}

const started = performance.now();
const server = Bun.spawn([process.execPath, 'src/server.js'], {
  cwd: ROOT,
  env: { ...process.env, PORT: String(PORT), HOST: '127.0.0.1', PROFILE_DB: ':memory:', MEDIA_DIR: scratch, SITE_PASSWORD: '' },
  stdout: 'ignore',
  stderr: 'inherit',
});
try {
  for (;;) {
    try {
      await fetch(`${BASE}/healthz`);
      break;
    } catch {
      await Bun.sleep(10);
    }
  }
  console.log(`start: ${Math.round(performance.now() - started)} ms`);
  console.log(`idle memory: ${mb(sample(server.pid, new Map()))}`);
  pageWeight();
  console.log(`requests/s: /healthz ${await throughput('/healthz')}, /styles.css ${await throughput('/styles.css')}`);

  const viewers = await Promise.all(Array.from({ length: VIEWERS }, client));
  const created = await viewers[0].send('room:create', { url: `${BASE}/media/demo.mp4` });
  for (const viewer of viewers.slice(1)) await viewer.send('room:join', { roomId: created.roomId });
  const delays = [];
  for (let round = 0; round < 10; round += 1) {
    await Bun.sleep(400);
    let left = VIEWERS;
    const sent = performance.now();
    await new Promise((done) => {
      for (const viewer of viewers) viewer.onChat = () => --left || done();
      viewers[0].send('room:chat', { text: 'ping' });
    });
    delays.push(performance.now() - sent);
  }
  delays.sort((a, b) => a - b);
  console.log(`room of ${VIEWERS}: message reaches everyone in ${delays[5].toFixed(1)} ms (median), memory ${mb(sample(server.pid, new Map()))}`);
  for (const viewer of viewers) viewer.close();

  if (videoUrl) {
    const owner = await client();
    await Bun.sleep(200);
    const begin = performance.now();
    await owner.send('room:create', { url: videoUrl });
    const ticks = new Map();
    let peak = 0;
    let first = 0;
    for (;;) {
      peak = Math.max(peak, sample(server.pid, ticks));
      const job = await (await fetch(`${BASE}/api/media?url=${encodeURIComponent(videoUrl)}`)).json();
      if (job.status === 'error') throw new Error(job.error);
      if (job.status === 'ready') {
        first ||= performance.now() - begin;
        const playlist = await (await fetch(BASE + job.src)).text();
        if (playlist.includes('#EXT-X-ENDLIST')) break;
      }
      await Bun.sleep(200);
    }
    const total = (performance.now() - begin) / 1000;
    const cpu = [...ticks.values()].reduce((sum, value) => sum + value, 0) / 100;
    const size = [...new Bun.Glob('*/*.{m4s,mp4}').scanSync(scratch)]
      .reduce((sum, file) => sum + Bun.file(join(scratch, file)).size, 0);
    console.log(`video: first segments ${(first / 1000).toFixed(1)} s, complete ${total.toFixed(1)} s, peak memory ${mb(peak)}, CPU ${cpu.toFixed(1)} s, disk ${mb(size)}`);
    owner.close();
  }
} finally {
  server.kill();
  await server.exited;
  rmSync(scratch, { recursive: true, force: true });
}
process.exit(0);
