import { store, profileStore } from '../context.js';
import { RoomError } from '../rooms/store.js';
import { ack, expectedRoom, publish, publishQueue, publishPlayback } from './publish.js';
import { hydrateItem, prepareUpcoming } from './lifecycle.js';

export const actionHandlers = {
  'room:queue:add'(ws, message) {
    const addAt = Date.now();
    if (addAt - ws.data.lastQueueAt > 1000) ws.data.queueBurst = 0;
    ws.data.queueBurst = (ws.data.queueBurst || 0) + 1;
    if (ws.data.queueBurst > 3) {
      throw new RoomError('rate_limited', 'Слишком часто добавляешь видео.');
    }
    ws.data.lastQueueAt = addAt;
    const { room, item } = store.addQueueItem({
      roomId: expectedRoom(ws),
      socketId: ws.data.id,
      url: message.url,
    });
    profileStore.increment(ws.data.ipHash, 'videos');
    publishQueue(room);
    ack(ws, message, { itemUid: item.uid });
    void hydrateItem(room.id, item);
    prepareUpcoming(room.id);
  },

  'room:queue:select'(ws, message) {
    const { room, item } = store.selectQueueItem({
      roomId: expectedRoom(ws),
      socketId: ws.data.id,
      itemId: message.itemId,
    });
    publishQueue(room);
    publishPlayback(room);
    prepareUpcoming(room.id);
    ack(ws, message, { itemUid: item.uid });
  },

  'room:queue:remove'(ws, message) {
    const { room, currentChanged } = store.removeQueueItem({
      roomId: expectedRoom(ws),
      socketId: ws.data.id,
      itemId: message.itemId,
    });
    publishQueue(room);
    if (currentChanged) publishPlayback(room);
    prepareUpcoming(room.id);
    ack(ws, message);
  },

  'room:queue:step'(ws, message) {
    const { room, item } = store.stepQueue({
      roomId: expectedRoom(ws),
      socketId: ws.data.id,
      direction: message.direction === -1 ? -1 : 1,
    });
    if (item) {
      publishQueue(room);
      publishPlayback(room);
      prepareUpcoming(room.id);
    }
    ack(ws, message, { itemUid: item?.uid || null });
  },

  'room:queue:move'(ws, message) {
    const { room } = store.moveQueueItem({
      roomId: expectedRoom(ws),
      socketId: ws.data.id,
      itemId: message.itemId,
      toIndex: message.toIndex,
    });
    publishQueue(room);
    prepareUpcoming(room.id);
    ack(ws, message);
  },

  'room:player'(ws, message) {
    const { room, playback } = store.setPlayback({
      roomId: expectedRoom(ws),
      socketId: ws.data.id,
      action: message.action || {},
    });
    publishPlayback(room, playback);
    ack(ws, message, { playback });
  },

  'room:chat'(ws, message) {
    const { room, message: chatMessage } = store.addChatMessage({
      roomId: expectedRoom(ws),
      socketId: ws.data.id,
      text: message.text,
    });
    profileStore.increment(ws.data.ipHash, 'messages');
    publish(room.id, { type: 'chat:new', message: chatMessage });
    ack(ws, message, { at: chatMessage.at });
  },

  'room:reaction'(ws, message) {
    const { room, reaction } = store.addReaction({
      roomId: expectedRoom(ws),
      socketId: ws.data.id,
      emoji: message.emoji,
    });
    profileStore.increment(ws.data.ipHash, 'reactions');
    publish(room.id, { type: 'reaction', reaction });
    ack(ws, message, { at: reaction.at });
  },
};
