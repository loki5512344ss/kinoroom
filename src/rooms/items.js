import { parseVideoUrl } from '../../shared/providers.js';

export const ROOM_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

export const ROOM_ID_LENGTH = 6;

export const QUEUE_LIMIT = 100;

export const CHAT_LIMIT = 100;

export const CHAT_RATE_MS = 350;

export const MAX_MEMBERS = 25;

export const REACTION_RATE_MS = 400;

export const ROOM_TTL_MS = 10 * 60 * 1000;

export const COLORS = ['amber', 'teal', 'rose', 'blue', 'lime', 'violet'];

export class RoomError extends Error {
  constructor(code, message) {
    super(message);
    this.name = 'RoomError';
    this.code = code;
  }
}

export function makeRoomId() {
  const bytes = crypto.getRandomValues(new Uint8Array(ROOM_ID_LENGTH));
  return [...bytes].map((byte) => ROOM_ALPHABET[byte % ROOM_ALPHABET.length]).join('');
}

export function sanitizeName(raw) {
  const name = String(raw ?? '')
    .replace(/[\u0000-\u001f\u007f]/g, '')
    .replace(/[\u200b-\u200f\u202a-\u202e\u2066-\u2069]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 24);
  return name || 'Гость';
}

export function sanitizeChat(raw) {
  return String(raw ?? '')
    .replace(/[\u0000-\u001f\u007f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 500);
}

export function colorForName(name) {
  let hash = 0;
  for (const char of name) hash = (hash * 31 + char.codePointAt(0)) >>> 0;
  return COLORS[hash % COLORS.length];
}

export function fallbackTitle(item) {
  if (item.provider === 'direct') {
    try {
      const name = decodeURIComponent(new URL(item.url).pathname.split('/').pop() || '');
      return name || 'Прямое видео';
    } catch {
      return 'Прямое видео';
    }
  }
  return `${item.providerLabel} · ${item.id}`;
}

export function itemFromUrl(raw, socketId, now) {
  const parsed = parseVideoUrl(raw);
  if (!parsed) {
    throw new RoomError('invalid_url', 'Не удалось понять ссылку. Поддерживаются YouTube, Vimeo, Rutube, VK, OK, Archive и прямые MP4/HLS.');
  }
  return {
    ...parsed,
    uid: crypto.randomUUID(),
    title: fallbackTitle(parsed),
    author: '',
    duration: 0,
    addedBy: socketId,
    createdAt: now,
  };
}

export function publicItem(item) {
  return {
    uid: item.uid,
    provider: item.provider,
    providerLabel: item.providerLabel,
    providerShort: item.providerShort,
    providerTone: item.providerTone,
    synced: item.synced,
    id: item.id,
    url: item.url,
    embedUrl: item.embedUrl || '',
    title: item.title,
    author: item.author || '',
    thumbnail: item.thumbnail || '',
    directType: item.directType || '',
    duration: item.duration || 0,
    addedBy: item.addedBy,
  };
}

export function resetPlayback(room, item) {
  room.currentId = item?.uid || null;
  room.playback = {
    playing: false,
    position: 0,
    rate: 1,
    duration: Number(item?.duration) || 0,
    updatedAt: Date.now(),
  };
}
