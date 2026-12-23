// Per-address limits: one visitor must not be able to exhaust the server.
import { RoomError } from '../rooms/store.js';

const MAX_SOCKETS_PER_IP = 40;
const MAX_SOCKETS = 500;
const MAX_ROOMS_PER_MINUTE = 10;
const MAX_MESSAGES_PER_SECOND = 40;

const sockets = new Map();
const creations = new Map();
let total = 0;

export function canConnect(ip) {
  return total < MAX_SOCKETS && (sockets.get(ip) || 0) < MAX_SOCKETS_PER_IP;
}

export function opened(ip) {
  total += 1;
  sockets.set(ip, (sockets.get(ip) || 0) + 1);
}

export function closed(ip) {
  total -= 1;
  const left = (sockets.get(ip) || 1) - 1;
  if (left) sockets.set(ip, left);
  else sockets.delete(ip);
}

export function flooding(data) {
  const second = Math.floor(Date.now() / 1000);
  if (data.floodSecond !== second) {
    data.floodSecond = second;
    data.floodCount = 0;
  }
  return ++data.floodCount > MAX_MESSAGES_PER_SECOND;
}

export function countRoomCreation(ip, now = Date.now()) {
  const recent = (creations.get(ip) || []).filter((stamp) => now - stamp < 60_000);
  if (recent.length >= MAX_ROOMS_PER_MINUTE) {
    throw new RoomError('rate_limited', 'Слишком много новых комнат. Подожди минуту.');
  }
  if (creations.size > 10_000) creations.clear();
  creations.set(ip, [...recent, now]);
}
