import { store, profileStore } from '../context.js';
import { ProfileError } from '../profiles.js';
import { RoomError } from '../rooms/store.js';
import { ack, expectedRoom, publish, publishTo, publishUsers } from './publish.js';
import { cleanupSocket, hydrateItem, prepareUpcoming } from './lifecycle.js';
import { countRoomCreation } from './limits.js';

export const memberHandlers = {
  'room:create'(ws, message) {
    if (Date.now() - ws.data.lastCreateAt < 4000) {
      throw new RoomError('rate_limited', 'Подожди пару секунд перед созданием новой комнаты.');
    }
    countRoomCreation(ws.data.ip);
    cleanupSocket(ws, false);
    const profile = ws.data.profile;
    const { room, item } = store.createRoom({
      socketId: ws.data.id,
      name: profile.nickname,
      avatar: profile.avatar,
      url: message.url,
      title: message.title,
      player: message.player,
    });
    ws.data.lastCreateAt = Date.now();
    ws.data.roomId = room.id;
    profileStore.increment(ws.data.ipHash, 'roomsCreated');
    ws.subscribe(`room:${room.id}`);
    ack(ws, message, { roomId: room.id, selfId: ws.data.id, hostToken: room.hostToken, snapshot: store.snapshot(room, ws.data.id) });
    if (item) void hydrateItem(room.id, item);
    prepareUpcoming(room.id);
  },

  'room:join'(ws, message) {
    const attemptAt = Date.now();
    ws.data.joinWindow = ws.data.joinWindow.filter((stamp) => attemptAt - stamp < 60_000);
    if (ws.data.joinWindow.length >= 30) {
      throw new RoomError('rate_limited', 'Слишком много попыток входа. Подожди минуту.');
    }
    ws.data.joinWindow.push(attemptAt);
    cleanupSocket(ws, false);
    const profile = ws.data.profile;
    const { room } = store.joinRoom({
      roomId: message.roomId,
      socketId: ws.data.id,
      name: profile.nickname,
      avatar: profile.avatar,
      hostToken: typeof message.hostToken === 'string' ? message.hostToken : '',
    });
    ws.data.roomId = room.id;
    profileStore.increment(ws.data.ipHash, 'roomsJoined');
    ws.subscribe(`room:${room.id}`);
    ack(ws, message, { roomId: room.id, selfId: ws.data.id, snapshot: store.snapshot(room, ws.data.id) });
    publishUsers(room);
    const joinedUser = room.users.get(ws.data.id);
    const system = store.addSystemMessage({ roomId: room.id, text: `${joinedUser.name} в комнате` });
    publish(room.id, { type: 'chat:new', message: system.message });
  },

  'profile:update'(ws, message) {
    const timestamp = Date.now();
    if (timestamp - ws.data.lastProfileAt < 5000) {
      throw new ProfileError('rate_limited', 'Профиль можно менять раз в 5 секунд.');
    }
    const updated = profileStore.update(ws.data.ipHash, {
      nickname: message.nickname,
      avatar: message.avatar,
    });
    ws.data.lastProfileAt = timestamp;
    ws.data.profile = updated;
    if (ws.data.roomId) {
      const { room, user, oldName } = store.updateUserProfile({
        roomId: ws.data.roomId,
        socketId: ws.data.id,
        name: updated.nickname,
        avatar: updated.avatar,
      });
      publishUsers(room);
      if (oldName !== user.name) {
        const system = store.addSystemMessage({
          roomId: room.id,
          text: `${oldName} теперь ${user.name}`,
        });
        publish(room.id, { type: 'chat:new', message: system.message });
      }
    }
    ack(ws, message, { profile: updated });
  },

  'room:host:give'(ws, message) {
    const { room, target } = store.transferHost({ roomId: expectedRoom(ws), socketId: ws.data.id, targetId: message.userId });
    publishTo(target.id, { type: 'room:host-token', roomId: room.id, hostToken: room.hostToken });
    publishUsers(room);
    const system = store.addSystemMessage({ roomId: room.id, text: `${target.name} теперь ведущий` });
    publish(room.id, { type: 'chat:new', message: system.message });
    ack(ws, message);
  },

  'room:settings'(ws, message) {
    const { room } = store.setGuestsCanAdd({ roomId: expectedRoom(ws), socketId: ws.data.id, allowed: message.guestsCanAdd });
    publish(room.id, { type: 'room:settings', guestsCanAdd: room.guestsCanAdd });
    ack(ws, message);
  },

  'room:leave'(ws, message) {
    cleanupSocket(ws, true);
    ack(ws, message);
  },

  'room:sync'(ws, message) {
    const syncAt = Date.now();
    if (syncAt - ws.data.lastSyncAt < 250) {
      throw new RoomError('rate_limited', 'Слишком часто синхронизируемся.');
    }
    ws.data.lastSyncAt = syncAt;
    const room = store.getRoom(expectedRoom(ws));
    ack(ws, message, { snapshot: store.snapshot(room, ws.data.id) });
  },

  'room:ping'(ws, message) {
    ack(ws, message, { serverNow: Date.now(), roomId: ws.data.roomId });
  },
};
