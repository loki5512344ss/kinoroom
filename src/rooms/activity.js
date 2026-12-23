import { avatarColor } from '../../shared/avatars.js';
import { REACTION_EMOJIS } from '../../shared/reactions.js';
import { CHAT_LIMIT, CHAT_RATE_MS, REACTION_RATE_MS, RoomError, sanitizeName, sanitizeChat, colorForName } from './items.js';

export function activityOps({ now, getRoom, requireHost, requireMember, touch }) {
  function setPlayback({ roomId, socketId, action }) {
    const room = getRoom(roomId);
    requireHost(room, socketId);
    if (!room.currentId) throw new RoomError('no_video', 'Сначала выбери видео.');
    const pb = room.playback;
    const position = Number(action.position);
    const duration = Number(action.duration);
    const rate = Number(action.rate);

    if (Number.isFinite(position)) pb.position = Math.max(0, Math.min(position, 60 * 60 * 24));
    if (Number.isFinite(duration) && duration >= 0) {
      pb.duration = Math.min(duration, 60 * 60 * 24);
      const current = room.queue.find((entry) => entry.uid === room.currentId);
      if (current) current.duration = pb.duration;
    }
    if (Number.isFinite(rate)) pb.rate = Math.max(0.25, Math.min(rate, 2));

    switch (action.type) {
      case 'play':
        pb.playing = true;
        break;
      case 'pause':
        pb.playing = false;
        break;
      case 'seek':
        break;
      case 'rate':
        break;
      case 'duration':
        break;
      case 'ended':
        pb.playing = false;
        if (pb.duration) pb.position = pb.duration;
        break;
      default:
        throw new RoomError('bad_action', 'Неизвестное действие плеера.');
    }
    pb.updatedAt = now();
    touch(room);
    return { room, playback: { ...pb } };
  }

  function beforeChat(room, socketId) {
    requireMember(room, socketId);
    const user = room.users.get(socketId);
    const timestamp = now();
    if (timestamp - user.lastMessageAt < CHAT_RATE_MS) {
      throw new RoomError('rate_limited', 'Слишком быстро. Подожди полсекунды.');
    }
    user.lastMessageAt = timestamp;
    return { user, timestamp };
  }

  function addChatMessage({ roomId, socketId, text }) {
    const room = getRoom(roomId);
    const clean = sanitizeChat(text);
    if (!clean) throw new RoomError('empty_message', 'Сообщение пустое.');
    const { user, timestamp } = beforeChat(room, socketId);
    const message = {
      id: crypto.randomUUID(),
      userId: user.id,
      name: user.name,
      color: user.color,
      avatar: user.avatar || '',
      text: clean,
      at: timestamp,
      system: false,
    };
    room.chat.push(message);
    if (room.chat.length > CHAT_LIMIT) room.chat.splice(0, room.chat.length - CHAT_LIMIT);
    touch(room);
    return { room, message };
  }

  function addSystemMessage({ roomId, text }) {
    const room = getRoom(roomId);
    const message = {
      id: crypto.randomUUID(),
      userId: 'system',
      name: 'KinoRoom',
      color: 'neutral',
      text: String(text).slice(0, 300),
      at: now(),
      system: true,
    };
    room.chat.push(message);
    if (room.chat.length > CHAT_LIMIT) room.chat.splice(0, room.chat.length - CHAT_LIMIT);
    touch(room);
    return { room, message };
  }

  function updateUserProfile({ roomId, socketId, name, avatar }) {
    const room = getRoom(roomId);
    requireMember(room, socketId);
    const user = room.users.get(socketId);
    const oldName = user.name;
    const cleanName = sanitizeName(name);
    const cleanAvatar = typeof avatar === 'string' ? avatar : '';
    user.name = cleanName;
    user.avatar = cleanAvatar;
    user.color = cleanAvatar ? avatarColor(cleanAvatar) : colorForName(cleanName);
    touch(room);
    return { room, user, oldName };
  }

  function addReaction({ roomId, socketId, emoji }) {
    const room = getRoom(roomId);
    requireMember(room, socketId);
    if (!REACTION_EMOJIS.includes(emoji)) {
      throw new RoomError('bad_reaction', 'Такой реакции нет.');
    }
    const user = room.users.get(socketId);
    const timestamp = now();
    if (timestamp - (user.lastReactionAt || 0) < REACTION_RATE_MS) {
      throw new RoomError('rate_limited', 'Реакции слишком быстро.');
    }
    user.lastReactionAt = timestamp;
    touch(room);
    return {
      room,
      reaction: {
        id: crypto.randomUUID(),
        userId: user.id,
        name: user.name,
        avatar: user.avatar || '',
        emoji,
        at: timestamp,
      },
    };
  }

  return { setPlayback, addChatMessage, addSystemMessage, updateUserProfile, addReaction };
}
