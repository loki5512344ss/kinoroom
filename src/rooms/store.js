import { avatarColor } from '../../shared/avatars.js';
import { makeRoomId, MAX_MEMBERS, ROOM_TTL_MS, RoomError, sanitizeName, colorForName, itemFromUrl, publicItem, resetPlayback } from './items.js';
import { activityOps } from './activity.js';
import { queueOps } from './queue.js';

export { RoomError, sanitizeName } from './items.js';

export function createRoomStore({ now = Date.now, roomIdFactory = makeRoomId } = {}) {
  const rooms = new Map();
  const sockets = new Map();

  function touch(room) {
    room.lastActivityAt = now();
    room.emptySince = room.users.size === 0 ? room.emptySince || now() : null;
  }

  function getRoom(roomId) {
    const room = rooms.get(String(roomId || '').toUpperCase());
    if (!room) throw new RoomError('room_not_found', 'Комната не найдена или уже закрыта.');
    return room;
  }

  function requireMember(room, socketId) {
    if (!room.users.has(socketId)) {
      throw new RoomError('not_in_room', 'Ты не в этой комнате.');
    }
  }

  function requireHost(room, socketId) {
    requireMember(room, socketId);
    if (room.hostId !== socketId) {
      throw new RoomError('not_host', 'Перемоткой управляет ведущий комнаты.');
    }
  }

  // A late joiner needs where the video is now, not where play was pressed.
  function playbackNow(playback) {
    if (!playback.playing) return { ...playback };
    const timestamp = now();
    const position = playback.position + ((timestamp - playback.updatedAt) / 1000) * playback.rate;
    const limit = playback.duration > 0 ? playback.duration : position;
    return { ...playback, position: Math.min(position, limit), updatedAt: timestamp };
  }

  function snapshot(room, selfId = null) {
    return {
      id: room.id,
      title: room.title,
      createdAt: room.createdAt,
      player: room.player,
      guestsCanAdd: room.guestsCanAdd,
      hostId: room.hostId,
      selfId,
      users: [...room.users.values()]
        .sort((a, b) => a.joinedAt - b.joinedAt)
        .map((user) => ({
          id: user.id,
          name: user.name,
          color: user.color,
          avatar: user.avatar || '',
          joinedAt: user.joinedAt,
          isHost: user.id === room.hostId,
        })),
      queue: room.queue.map(publicItem),
      currentId: room.currentId,
      playback: playbackNow(room.playback),
      chat: room.chat.map((message) => ({ ...message })),
      serverNow: now(),
    };
  }

  function createRoom({ socketId, name, avatar = '', url, title = '', player = 'server' }) {
    const cleanName = sanitizeName(name);
    const cleanAvatar = typeof avatar === 'string' ? avatar : '';
    if (rooms.size > 1000) {
      throw new RoomError('server_busy', 'Слишком много комнат. Попробуй позже.');
    }

    let id = '';
    for (let attempt = 0; attempt < 30; attempt += 1) {
      const candidate = roomIdFactory();
      if (!rooms.has(candidate)) {
        id = candidate;
        break;
      }
    }
    if (!id) throw new RoomError('server_busy', 'Не удалось создать комнату. Попробуй ещё раз.');

    const timestamp = now();
    const room = {
      id,
      title: String(title || '').trim().slice(0, 60) || 'Кинокомната',
      // 'youtube' embeds the official player; anything else streams through us.
      player: player === 'youtube' ? 'youtube' : 'server',
      createdAt: timestamp,
      lastActivityAt: timestamp,
      emptySince: null,
      hostId: socketId,
      hostToken: crypto.randomUUID(),
      guestsCanAdd: true,
      users: new Map(),
      queue: [],
      currentId: null,
      playback: { playing: false, position: 0, rate: 1, duration: 0, updatedAt: timestamp },
      chat: [],
    };

    const user = {
      id: socketId,
      name: cleanName,
      color: cleanAvatar ? avatarColor(cleanAvatar) : colorForName(cleanName),
      avatar: cleanAvatar,
      joinedAt: timestamp,
      lastMessageAt: 0,
      lastReactionAt: 0,
    };
    room.users.set(socketId, user);
    if (url) {
      const item = itemFromUrl(url, socketId, timestamp);
      room.queue.push(item);
      resetPlayback(room, item);
      room.playback.updatedAt = timestamp;
    }

    rooms.set(id, room);
    sockets.set(socketId, id);
    return { room, item: room.queue[0] || null };
  }

  function joinRoom({ roomId, socketId, name, avatar = '', hostToken = '' }) {
    const room = getRoom(roomId);
    const cleanName = sanitizeName(name);
    const existing = room.users.get(socketId);
    if (!existing && room.users.size >= MAX_MEMBERS) {
      throw new RoomError('room_full', `В комнате уже ${MAX_MEMBERS} участников.`);
    }
    const cleanAvatar = typeof avatar === 'string' ? avatar : existing?.avatar || '';
    if (existing) {
      existing.name = cleanName;
      existing.avatar = cleanAvatar;
      existing.color = cleanAvatar ? avatarColor(cleanAvatar) : colorForName(cleanName);
    } else {
      room.users.set(socketId, {
        id: socketId,
        name: cleanName,
        color: cleanAvatar ? avatarColor(cleanAvatar) : colorForName(cleanName),
        avatar: cleanAvatar,
        joinedAt: now(),
        lastMessageAt: 0,
        lastReactionAt: 0,
      });
    }
    if (!room.hostId || (hostToken && hostToken === room.hostToken)) room.hostId = socketId;
    sockets.set(socketId, room.id);
    touch(room);
    return { room };
  }

  function leaveRoom(socketId) {
    const roomId = sockets.get(socketId);
    if (!roomId) return null;
    sockets.delete(socketId);
    const room = rooms.get(roomId);
    if (!room) return null;

    const user = room.users.get(socketId) || null;
    room.users.delete(socketId);
    const hostChanged = room.hostId === socketId;
    if (hostChanged) {
      const nextHost = [...room.users.values()].sort((a, b) => a.joinedAt - b.joinedAt)[0];
      room.hostId = nextHost?.id || null;
    }
    touch(room);
    return { room, user, hostChanged, roomEmpty: room.users.size === 0 };
  }

  // A new token makes the previous host's saved one useless.
  function transferHost({ roomId, socketId, targetId }) {
    const room = getRoom(roomId);
    requireHost(room, socketId);
    const target = room.users.get(targetId);
    if (!target) throw new RoomError('user_not_found', 'Этот участник уже вышел.');
    room.hostId = target.id;
    room.hostToken = crypto.randomUUID();
    touch(room);
    return { room, target };
  }

  function setGuestsCanAdd({ roomId, socketId, allowed }) {
    const room = getRoom(roomId);
    requireHost(room, socketId);
    room.guestsCanAdd = Boolean(allowed);
    touch(room);
    return { room };
  }

  // The current video and the next one: the only ones worth downloading now.
  function upcomingItems(room) {
    const index = Math.max(0, room.queue.findIndex((entry) => entry.uid === room.currentId));
    const { playing, position, duration } = room.playback;
    const finished = !playing && duration > 0 && position >= duration - 1;
    return room.queue
      .slice(index + (finished ? 1 : 0), index + 2)
      .filter((item) => room.player !== 'youtube' || item.provider !== 'youtube');
  }

  function activeRooms() {
    return [...rooms.values()]
      .filter((room) => room.users.size > 0)
      .map((room) => {
        const item = room.queue.find((entry) => entry.uid === room.currentId);
        return { id: room.id, title: item?.title || '', thumbnail: item?.thumbnail || '', users: room.users.size };
      });
  }

  function neededUrls() {
    const urls = new Set();
    for (const room of rooms.values()) {
      if (room.users.size > 0) for (const item of upcomingItems(room)) urls.add(item.url);
    }
    return urls;
  }

  function prune() {
    const timestamp = now();
    let removed = 0;
    for (const [id, room] of rooms) {
      if (room.users.size === 0 && room.emptySince && timestamp - room.emptySince > ROOM_TTL_MS) {
        rooms.delete(id);
        removed += 1;
      }
    }
    return removed;
  }

  function stats() {
    return {
      rooms: rooms.size,
      users: sockets.size,
      queueItems: [...rooms.values()].reduce((sum, room) => sum + room.queue.length, 0),
    };
  }

  const core = { now, getRoom, requireHost, requireMember, touch };
  return {
    createRoom,
    joinRoom,
    leaveRoom,
    getRoom,
    snapshot,
    ...queueOps(core),
    ...activityOps(core),
    prune,
    stats,
    activeRooms,
    neededUrls,
    upcomingItems,
    transferHost,
    setGuestsCanAdd,
    isHost: (room, socketId) => room.hostId === socketId,
  };
}
