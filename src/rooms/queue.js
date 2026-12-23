import { QUEUE_LIMIT, RoomError, itemFromUrl, resetPlayback } from './items.js';

export function queueOps({ now, getRoom, requireHost, requireMember, touch }) {
  function addQueueItem({ roomId, socketId, url }) {
    const room = getRoom(roomId);
    requireMember(room, socketId);
    if (!room.guestsCanAdd && room.hostId !== socketId) {
      throw new RoomError('queue_locked', 'Ведущий запретил добавлять видео.');
    }
    if (room.queue.length >= QUEUE_LIMIT) {
      throw new RoomError('queue_full', 'В очереди уже 100 видео.');
    }
    const item = itemFromUrl(url, socketId, now());
    room.queue.push(item);
    if (!room.currentId) resetPlayback(room, item);
    touch(room);
    return { room, item };
  }

  function updateQueueItem({ roomId, itemId, patch = {} }) {
    const room = getRoom(roomId);
    const item = room.queue.find((entry) => entry.uid === itemId);
    if (!item) return null;
    if (typeof patch.title === 'string' && patch.title.trim()) item.title = patch.title.trim().slice(0, 160);
    if (typeof patch.author === 'string' && patch.author.trim()) item.author = patch.author.trim().slice(0, 100);
    if (typeof patch.thumbnail === 'string' && /^https?:\/\//.test(patch.thumbnail)) item.thumbnail = patch.thumbnail;
    if (Number.isFinite(patch.duration) && patch.duration > 0) item.duration = patch.duration;
    touch(room);
    return { room, item };
  }

  function selectQueueItem({ roomId, socketId, itemId }) {
    const room = getRoom(roomId);
    requireHost(room, socketId);
    const item = room.queue.find((entry) => entry.uid === itemId);
    if (!item) throw new RoomError('item_not_found', 'Видео уже нет в очереди.');
    resetPlayback(room, item);
    room.playback.updatedAt = now();
    touch(room);
    return { room, item };
  }

  function removeQueueItem({ roomId, socketId, itemId }) {
    const room = getRoom(roomId);
    requireHost(room, socketId);
    const index = room.queue.findIndex((entry) => entry.uid === itemId);
    if (index < 0) throw new RoomError('item_not_found', 'Видео уже нет в очереди.');
    const [removed] = room.queue.splice(index, 1);
    let currentChanged = false;
    if (room.currentId === removed.uid) {
      const next = room.queue[index] || room.queue[index - 1] || null;
      resetPlayback(room, next);
      room.playback.updatedAt = now();
      currentChanged = true;
    }
    touch(room);
    return { room, removed, currentChanged };
  }

  function stepQueue({ roomId, socketId, direction = 1 }) {
    const room = getRoom(roomId);
    requireHost(room, socketId);
    if (!room.queue.length) return { room, item: null };
    const currentIndex = room.queue.findIndex((entry) => entry.uid === room.currentId);
    const nextIndex = Math.min(Math.max(currentIndex + direction, 0), room.queue.length - 1);
    const item = room.queue[nextIndex];
    if (!item || item.uid === room.currentId) return { room, item: null };
    resetPlayback(room, item);
    room.playback.updatedAt = now();
    touch(room);
    return { room, item };
  }

  function moveQueueItem({ roomId, socketId, itemId, toIndex }) {
    const room = getRoom(roomId);
    requireHost(room, socketId);
    const from = room.queue.findIndex((entry) => entry.uid === itemId);
    if (from < 0) throw new RoomError('item_not_found', 'Видео уже нет в очереди.');
    const target = Number(toIndex);
    const to = Math.max(0, Math.min(Number.isFinite(target) ? Math.trunc(target) : from, room.queue.length - 1));
    if (from === to) return { room, moved: false };
    const [item] = room.queue.splice(from, 1);
    room.queue.splice(to, 0, item);
    touch(room);
    return { room, moved: true };
  }

  return { addQueueItem, updateQueueItem, selectQueueItem, removeQueueItem, stepQueue, moveQueueItem };
}
