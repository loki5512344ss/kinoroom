import { store, media } from '../context.js';
import { oembedUrl } from '../../shared/providers.js';
import { publish, publishUsers, publishQueue } from './publish.js';

export function cleanupSocket(ws, announce) {
  if (!ws.data.roomId) return;
  const roomId = ws.data.roomId;
  const result = store.leaveRoom(ws.data.id);
  try {
    ws.unsubscribe(`room:${roomId}`);
  } catch {
    // Already unsubscribed.
  }
  ws.data.roomId = null;
  if (!result?.room) return;
  publishUsers(result.room);
  if (announce && result.user) {
    const system = store.addSystemMessage({ roomId, text: `${result.user.name} выходит` });
    publish(roomId, { type: 'chat:new', message: system.message });
  }
}

export { hydrateItem };

// Called whenever the current video or what follows it may have changed.
export function prepareUpcoming(roomId) {
  const room = store.getRoom(roomId);
  for (const item of store.upcomingItems(room)) {
    if (item.provider === 'direct') continue;
    media.prepare(item.url, (title) => {
      const updated = store.updateQueueItem({ roomId, itemId: item.uid, patch: { title } });
      if (updated) publishQueue(updated.room);
    });
  }
}

async function hydrateItem(roomId, item) {
  const endpoint = oembedUrl(item);
  if (!endpoint) return;
  try {
    const response = await fetch(endpoint, {
      headers: { 'User-Agent': 'KinoRoom/1.0 (+local watch party)' },
      signal: AbortSignal.timeout(4000),
    });
    if (!response.ok) return;
    const data = await response.json();
    const patch = {};
    if (typeof data.title === 'string' && data.title.trim()) patch.title = data.title;
    if (typeof data.author_name === 'string' && data.author_name.trim()) patch.author = data.author_name;
    if (typeof data.thumbnail_url === 'string' && data.thumbnail_url.startsWith('https://')) {
      patch.thumbnail = data.thumbnail_url;
    }
    const updated = store.updateQueueItem({ roomId, itemId: item.uid, patch });
    if (updated) publishQueue(updated.room);
  } catch {
    // oEmbed is a nice-to-have; playback must not depend on it.
  }
}
