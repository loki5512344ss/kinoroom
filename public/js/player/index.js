import { createYouTube } from './youtube.js';
import { createDirect } from './direct.js';
import { emit } from './shared.js';

// The server downloads the video first; wait for it and report progress.
async function serverSource(item, onEvent, isStale) {
  for (;;) {
    const response = await fetch(`/api/media?url=${encodeURIComponent(item.url)}`);
    if (isStale()) throw new Error('Плеер закрыт');
    if (!response.ok) throw new Error('Сервер не знает это видео. Добавь ссылку заново.');
    const job = await response.json();
    if (job.status === 'ready') return job;
    if (job.status === 'error') throw new Error(job.error);
    emit(onEvent, { type: 'progress' });
    await new Promise((resolve) => setTimeout(resolve, 1000));
    if (isStale()) throw new Error('Плеер закрыт');
  }
}

export async function createPlayer({ mount, item, onEvent, isStale = () => false, embed = false }) {
  mount.replaceChildren();
  if (!item) throw new Error("Видео не выбрано.");
  if (embed && item.provider === "youtube") return createYouTube({ mount, item, onEvent });
  if (item.provider === "direct") return createDirect({ mount, item, onEvent });
  const job = await serverSource(item, onEvent, isStale);
  return createDirect({ mount, item: { ...item, url: job.src, directType: "stream", duration: job.duration }, onEvent });
}
