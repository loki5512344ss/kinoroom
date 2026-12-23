import { store } from '../context.js';
import { ProfileError } from '../profiles.js';
import { RoomError } from '../rooms/store.js';

let server = null;

export function setServer(instance) {
  server = instance;
}

export function send(ws, payload) {
  try {
    ws.send(JSON.stringify(payload));
  } catch {
    // The socket may have closed between events.
  }
}

export function ack(ws, message, payload = {}) {
  send(ws, { type: 'ack', id: message.id, ok: true, ...payload });
}

export function fail(ws, message, error) {
  const known = error instanceof RoomError || error instanceof ProfileError;
  if (!known) console.error('[kinoroom]', error);
  send(ws, {
    type: 'ack',
    id: message?.id,
    ok: false,
    code: known ? error.code : 'server_error',
    error: known ? error.message : 'Внутренняя ошибка сервера.',
  });
}

export function expectedRoom(ws) {
  if (!ws.data.roomId) throw new RoomError('not_in_room', 'Сначала войди в комнату.');
  return ws.data.roomId;
}

export function publish(roomId, payload) {
  server.publish(`room:${roomId}`, JSON.stringify(payload));
}

export function publishTo(socketId, payload) {
  server.publish(`user:${socketId}`, JSON.stringify(payload));
}

export function publishUsers(room) {
  const snap = store.snapshot(room);
  publish(room.id, { type: 'room:users', users: snap.users, hostId: snap.hostId });
}

export function publishQueue(room) {
  const snap = store.snapshot(room);
  publish(room.id, { type: 'queue:snapshot', queue: snap.queue, currentId: snap.currentId });
}

export function publishPlayback(room, playback = room.playback) {
  publish(room.id, { type: 'room:playback', playback, currentId: room.currentId, serverNow: Date.now() });
}
