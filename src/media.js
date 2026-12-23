// Turns a queued link into HLS segments while yt-dlp is still downloading it.
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const MAX_CACHE_BYTES = Number(process.env.MEDIA_MAX_GB || 10) * 1024 ** 3;
const MAX_MINUTES = Number(process.env.MEDIA_MAX_MINUTES || 240);
const PARALLEL = 2;
const TIMEOUT_MS = 60 * 60 * 1000;
const START_SEGMENTS = 2;
// Time to survive a page reload or a viewer who lags behind the host.
const KEEP_UNNEEDED_MS = 30_000;
const CACHE_NAME = /^[a-f0-9]{16}$/;
const FILE_PATH = /^[a-f0-9]{16}\/(index\.m3u8|init\.mp4|seg\d+\.m4s)$/;
const FAILED = 'Не получилось загрузить. Возможно, это эфир, закрытое или слишком длинное видео.';

export class MediaCache {
  constructor(dir, { command = 'yt-dlp' } = {}) {
    this.dir = dir;
    this.command = command;
    this.jobs = new Map();
    this.waiting = [];
    this.running = 0;
    mkdirSync(dir, { recursive: true });
  }

  // Only URLs passed here (from room queues) can ever be downloaded.
  prepare(url, onTitle) {
    let job = this.jobs.get(url);
    if (!job) {
      const key = createHash('sha256').update(url).digest('hex').slice(0, 16);
      job = { url, key, status: 'idle', error: '', title: '', duration: 0, procs: new Set(), listeners: new Set() };
      this.jobs.set(url, job);
    }
    if (onTitle) {
      if (job.title) onTitle(job.title);
      else job.listeners.add(onTitle);
    }
    this.ensure(job);
    return job;
  }

  status(url) {
    const job = this.jobs.get(url);
    if (!job) return null;
    this.ensure(job);
    return {
      status: job.status,
      error: job.error,
      duration: job.duration,
      src: job.status === 'ready' ? `/media/hls/${job.key}/index.m3u8` : '',
    };
  }

  filePath(name) {
    return FILE_PATH.test(name) ? join(this.dir, name) : null;
  }

  path(key) {
    return join(this.dir, key);
  }

  ensure(job) {
    if (job.status !== 'idle') return;
    job.status = 'loading';
    job.error = '';
    this.waiting.push(job);
    this.drain();
  }

  drain() {
    while (this.running < PARALLEL && this.waiting.length) {
      const job = this.waiting.shift();
      this.running += 1;
      job.cancelled = false;
      this.download(job)
        .catch((error) => {
          if (job.cancelled) return;
          console.error('[media]', job.url, error.message);
          job.status = 'error';
          job.error = FAILED;
          this.remove(job);
          // Allow a retry after a pause.
          setTimeout(() => {
            if (job.status === 'error') job.status = 'idle';
          }, 60_000).unref?.();
        })
        .finally(() => {
          this.running -= 1;
          this.drain();
        });
    }
  }

  spawn(job, cmd, stdout = 'ignore') {
    const proc = Bun.spawn(cmd, { stdout, stderr: 'pipe' });
    job.procs.add(proc);
    const stderr = new Response(proc.stderr).text();
    proc.done = proc.exited.then(async (code) => {
      job.procs.delete(proc);
      if (code !== 0) throw new Error((await stderr).trim().slice(-500) || `exit ${code}`);
    });
    return proc;
  }

  ytdlp(args) {
    return [this.command, '--no-playlist', '--no-warnings', '--js-runtimes', process.env.YTDLP_JS_RUNTIME || 'node', ...args];
  }

  async download(job) {
    const dir = this.path(job.key);
    rmSync(dir, { recursive: true, force: true });
    mkdirSync(dir, { recursive: true });
    const timer = setTimeout(() => this.kill(job), TIMEOUT_MS);
    let watcher;
    try {
      const probe = this.spawn(
        job,
        this.ytdlp(['-f', 'bv*[height<=1080]+ba/b[height<=1080]/b', '-S', 'res:1080,vcodec:h264,acodec:m4a', '-J', '--', job.url]),
        'pipe',
      );
      const text = await new Response(probe.stdout).text();
      await probe.done;
      const info = JSON.parse(text);
      if (info.is_live || info.duration > MAX_MINUTES * 60) throw new Error('live or too long');
      job.duration = Number(info.duration) || 0;
      job.title = String(info.title || '').trim();
      for (const listener of job.listeners) listener(job.title);
      job.listeners.clear();

      // One yt-dlp per stream writes into a FIFO; ffmpeg joins them into segments.
      const infoFile = join(dir, 'info.json');
      writeFileSync(infoFile, text);
      const formats = (info.requested_formats || [info]).map((format) => format.format_id);
      const fifos = formats.map((_, index) => join(dir, `pipe${index}`));
      if (Bun.spawnSync(['mkfifo', ...fifos]).exitCode !== 0) throw new Error('mkfifo failed');
      const downloads = formats.map((format, index) =>
        // The shell only redirects; every value stays a separate argument.
        this.spawn(job, ['sh', '-c', 'exec "$@" > "$0"', fifos[index], ...this.ytdlp(['--load-info-json', infoFile, '-f', format, '-q', '-o', '-'])]),
      );
      const muxer = this.spawn(job, [
        'ffmpeg', '-v', 'error', '-nostdin',
        ...fifos.flatMap((fifo) => ['-i', fifo]),
        '-map', '0:v:0', '-map', fifos.length > 1 ? '1:a:0' : '0:a:0?',
        '-c', 'copy', '-f', 'hls', '-hls_time', '4', '-hls_playlist_type', 'event',
        '-hls_segment_type', 'fmp4', '-hls_flags', 'temp_file',
        '-hls_segment_filename', join(dir, 'seg%d.m4s'), '-hls_fmp4_init_filename', 'init.mp4',
        join(dir, 'index.m3u8'),
      ]);
      watcher = setInterval(() => {
        if (job.status === 'loading' && this.segments(job) >= START_SEGMENTS) job.status = 'ready';
        // One huge video must not fill the disk before eviction gets a chance.
        if (this.size(dir) > MAX_CACHE_BYTES) this.kill(job);
      }, 250);
      await Promise.all([...downloads, muxer].map((proc) => proc.done));
      if (!this.segments(job)) throw new Error('no segments');
      job.status = 'ready';
      this.evict(job);
    } finally {
      clearTimeout(timer);
      clearInterval(watcher);
      this.kill(job);
    }
  }

  size(dir) {
    if (!existsSync(dir)) return 0;
    return readdirSync(dir).reduce((sum, file) => sum + (statSync(join(dir, file), { throwIfNoEntry: false })?.size || 0), 0);
  }

  segments(job) {
    const playlist = join(this.path(job.key), 'index.m3u8');
    return existsSync(playlist) ? readFileSync(playlist, 'utf8').split('#EXTINF').length - 1 : 0;
  }

  kill(job) {
    for (const proc of job.procs || []) proc.kill();
  }

  remove(job) {
    this.kill(job);
    rmSync(this.path(job.key), { recursive: true, force: true });
  }

  // Rooms live in memory, so files left by a previous run belong to nobody.
  clear() {
    for (const name of readdirSync(this.dir)) {
      if (/^[a-f0-9]{16}($|\.)/.test(name)) rmSync(join(this.dir, name), { recursive: true, force: true });
    }
  }

  // Delete videos that no room has needed for a while, finished or not.
  sweep(needed, now = Date.now()) {
    for (const job of this.jobs.values()) {
      if (job.status === 'idle' || job.status === 'error' || needed.has(job.url)) {
        job.unneededSince = 0;
        continue;
      }
      job.unneededSince ||= now;
      if (now - job.unneededSince < KEEP_UNNEEDED_MS) continue;
      job.cancelled = true;
      this.waiting = this.waiting.filter((entry) => entry !== job);
      this.remove(job);
      job.status = 'idle';
      job.unneededSince = 0;
    }
  }

  evict(keep) {
    const folders = readdirSync(this.dir)
      .filter((name) => CACHE_NAME.test(name))
      .map((name) => {
        const path = join(this.dir, name);
        const size = readdirSync(path).reduce((sum, file) => sum + statSync(join(path, file)).size, 0);
        return { name, path, size, time: statSync(path).mtimeMs };
      })
      .sort((a, b) => a.time - b.time);
    let total = folders.reduce((sum, folder) => sum + folder.size, 0);
    for (const folder of folders) {
      if (total <= MAX_CACHE_BYTES) break;
      if (folder.name === keep.key) continue;
      rmSync(folder.path, { recursive: true, force: true });
      for (const job of this.jobs.values()) if (job.key === folder.name) job.status = 'idle';
      total -= folder.size;
    }
  }

  stop() {
    for (const job of this.jobs.values()) this.kill(job);
  }
}
