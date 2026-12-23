import { beforeEach, describe, expect, test } from 'bun:test';
import { createRoomStore, RoomError, sanitizeName } from '../src/rooms/store.js';

const VIDEO_A = 'https://cdn.example.com/a.mp4';
const VIDEO_B = 'https://cdn.example.com/b.mp4';

describe('room store', () => {
  let clock;
  let store;
  let sequence;

  beforeEach(() => {
    clock = 1_000;
    sequence = 0;
    store = createRoomStore({
      now: () => clock,
      roomIdFactory: () => `ROOM${String(++sequence).padStart(2, '0')}`,
    });
  });

  test('creates a room, joins a friend and transfers host on leave', () => {
    const created = store.createRoom({ socketId: 'socket-a', name: '  Аня ', url: VIDEO_A });
    expect(created.room.id).toBe('ROOM01');
    expect(created.room.hostId).toBe('socket-a');
    expect(created.room.queue).toHaveLength(1);

    let snapshot = store.snapshot(created.room, 'socket-a');
    expect(snapshot.users).toHaveLength(1);
    expect(snapshot.users[0].name).toBe('Аня');
    expect(snapshot.currentId).toBe(created.item.uid);

    store.joinRoom({ roomId: created.room.id, socketId: 'socket-b', name: 'Боб' });
    snapshot = store.snapshot(created.room, 'socket-b');
    expect(snapshot.users).toHaveLength(2);
    expect(snapshot.users.find((user) => user.id === 'socket-b')?.name).toBe('Боб');

    const left = store.leaveRoom('socket-a');
    expect(left.hostChanged).toBe(true);
    expect(left.room.hostId).toBe('socket-b');
    expect(store.snapshot(left.room, 'socket-b').users[0].isHost).toBe(true);
  });

  test('host token lets the creator reclaim control after a refresh', () => {
    const { room } = store.createRoom({ socketId: 'creator', name: 'Аня', url: VIDEO_A });
    const token = room.hostToken;
    expect(typeof token).toBe('string');
    expect(token.length).toBeGreaterThan(20);
    expect('hostToken' in store.snapshot(room, 'creator')).toBe(false);

    store.joinRoom({ roomId: room.id, socketId: 'friend', name: 'Боб' });
    store.leaveRoom('creator');
    expect(room.hostId).toBe('friend');

    store.joinRoom({ roomId: room.id, socketId: 'creator-2', name: 'Аня', hostToken: token });
    expect(room.hostId).toBe('creator-2');
    expect(store.snapshot(room, 'creator-2').hostId).toBe('creator-2');
  });

  test('rejects unsupported links and non-members', () => {
    expect(() => store.createRoom({ socketId: 'a', name: 'A', url: 'https://example.com/nope' })).toThrow(RoomError);
    expect(() => store.getRoom('NOPE00')).toThrow('Комната не найдена');
    expect(() => store.addQueueItem({ roomId: 'NOPE00', socketId: 'a', url: VIDEO_A })).toThrow('Комната не найдена');
  });

  test('host controls playback and participants cannot', () => {
    const { room, item } = store.createRoom({ socketId: 'host', name: 'Host', url: VIDEO_A });
    store.joinRoom({ roomId: room.id, socketId: 'guest', name: 'Guest' });

    const played = store.setPlayback({
      roomId: room.id,
      socketId: 'host',
      action: { type: 'play', position: 12.5, duration: 100, rate: 1.5 },
    });
    expect(played.playback.playing).toBe(true);
    expect(played.playback.position).toBe(12.5);
    expect(played.playback.rate).toBe(1.5);
    expect(played.playback.duration).toBe(100);

    const paused = store.setPlayback({
      roomId: room.id,
      socketId: 'host',
      action: { type: 'pause', position: 31 },
    });
    expect(paused.playback.playing).toBe(false);
    expect(paused.playback.position).toBe(31);

    const seeked = store.setPlayback({
      roomId: room.id,
      socketId: 'host',
      action: { type: 'seek', position: 44 },
    });
    expect(seeked.playback.position).toBe(44);
    expect(seeked.playback.playing).toBe(false);

    const rate = store.setPlayback({
      roomId: room.id,
      socketId: 'host',
      action: { type: 'rate', rate: 99, position: 45 },
    });
    expect(rate.playback.rate).toBe(2);

    const ended = store.setPlayback({
      roomId: room.id,
      socketId: 'host',
      action: { type: 'ended', position: 100 },
    });
    expect(ended.playback.playing).toBe(false);
    expect(ended.playback.position).toBe(100);
    expect(item.uid).toBe(room.currentId);

    expect(() =>
      store.setPlayback({
        roomId: room.id,
        socketId: 'guest',
        action: { type: 'play', position: 0 },
      }),
    ).toThrow('Перемоткой управляет ведущий');
  });

  test('queue select, step and remove are host-only and keep a current video', () => {
    const { room } = store.createRoom({ socketId: 'host', name: 'Host', url: VIDEO_A });
    const second = store.addQueueItem({ roomId: room.id, socketId: 'host', url: VIDEO_B }).item;
    expect(room.queue).toHaveLength(2);

    store.joinRoom({ roomId: room.id, socketId: 'guest', name: 'Guest' });
    expect(() =>
      store.selectQueueItem({ roomId: room.id, socketId: 'guest', itemId: second.uid }),
    ).toThrow('Перемоткой управляет ведущий');

    const stepped = store.stepQueue({ roomId: room.id, socketId: 'host', direction: 1 });
    expect(stepped.item.uid).toBe(second.uid);
    expect(room.currentId).toBe(second.uid);

    const removed = store.removeQueueItem({ roomId: room.id, socketId: 'host', itemId: second.uid });
    expect(removed.currentChanged).toBe(true);
    expect(room.queue).toHaveLength(1);
    expect(room.currentId).toBe(room.queue[0].uid);
  });

  test('chat sanitizes text and rate-limits a member', () => {
    const { room } = store.createRoom({ socketId: 'host', name: 'Host', url: VIDEO_A });
    const message = store.addChatMessage({ roomId: room.id, socketId: 'host', text: '  привет\nмир  ' }).message;
    expect(message.text).toBe('привет мир');
    expect(message.system).toBe(false);

    expect(() => store.addChatMessage({ roomId: room.id, socketId: 'host', text: 'ещё' })).toThrow('Слишком быстро');
    clock += 400;
    expect(store.addChatMessage({ roomId: room.id, socketId: 'host', text: 'ещё' }).message.text).toBe('ещё');

    const system = store.addSystemMessage({ roomId: room.id, text: 'Боб в комнате' }).message;
    expect(system.system).toBe(true);
    expect(store.snapshot(room).chat).toHaveLength(3);
  });

  test('names are bounded and cleaned', () => {
    expect(sanitizeName('  A\n B  ')).toBe('A B');
    expect(sanitizeName('')).toBe('Гость');
    expect(sanitizeName('x'.repeat(50))).toHaveLength(24);
  });

  test('empty rooms are pruned after the ttl', () => {
    const { room } = store.createRoom({ socketId: 'host', name: 'Host', url: VIDEO_A });
    store.leaveRoom('host');
    expect(store.stats().rooms).toBe(1);
    clock += 11 * 60 * 1000;
    expect(store.prune()).toBe(1);
    expect(store.stats().rooms).toBe(0);
    expect(room.users.size).toBe(0);
  });
});

describe('queue reorder, profile updates and reactions', () => {
  let clock;
  let store;

  beforeEach(() => {
    clock = 1_000;
    store = createRoomStore({ now: () => clock, roomIdFactory: () => 'MOVE01' });
  });

  test('host can reorder the queue without touching playback', () => {
    const { room } = store.createRoom({ socketId: 'host', name: 'Host', avatar: 'fox-amber', url: VIDEO_A });
    const b = store.addQueueItem({ roomId: room.id, socketId: 'host', url: VIDEO_B }).item;
    const c = store.addQueueItem({ roomId: room.id, socketId: 'host', url: `${VIDEO_B}?c=1` }).item;
    store.joinRoom({ roomId: room.id, socketId: 'guest', name: 'Guest', avatar: 'owl-teal' });
    store.setPlayback({ roomId: room.id, socketId: 'host', action: { type: 'play', position: 4, duration: 20 } });
    const before = { ...room.playback };

    expect(() => store.moveQueueItem({ roomId: room.id, socketId: 'guest', itemId: c.uid, toIndex: 0 })).toThrow('ведущий');
    const moved = store.moveQueueItem({ roomId: room.id, socketId: 'host', itemId: c.uid, toIndex: 0 });
    expect(moved.moved).toBe(true);
    expect(room.queue.map((item) => item.uid)).toEqual([c.uid, room.queue[1].uid, b.uid]);
    expect(room.playback).toEqual(before);
    expect(room.currentId).toBe(room.queue[1].uid);

    const clamped = store.moveQueueItem({ roomId: room.id, socketId: 'host', itemId: c.uid, toIndex: 999 });
    expect(clamped.moved).toBe(true);
    expect(room.queue.at(-1).uid).toBe(c.uid);
  });

  test('profile update changes the room user and keeps host identity', () => {
    const { room } = store.createRoom({ socketId: 'host', name: 'Старый', avatar: 'fox-amber', url: VIDEO_A });
    const result = store.updateUserProfile({
      roomId: room.id,
      socketId: 'host',
      name: 'Новый',
      avatar: 'bot-violet',
    });
    expect(result.oldName).toBe('Старый');
    expect(result.user.name).toBe('Новый');
    expect(result.user.avatar).toBe('bot-violet');
    expect(result.user.color).toBe('violet');
    expect(room.hostId).toBe('host');
    const snapshot = store.snapshot(room, 'host');
    expect(Object.keys(snapshot.users[0]).sort()).toEqual(['avatar', 'color', 'id', 'isHost', 'joinedAt', 'name']);
    expect('hostToken' in snapshot.users[0]).toBe(false);
  });

  test('reactions are allowlisted, throttled, and do not enter chat', () => {
    const { room } = store.createRoom({ socketId: 'host', name: 'Host', avatar: 'fox-amber', url: VIDEO_A });
    const first = store.addReaction({ roomId: room.id, socketId: 'host', emoji: '🔥' });
    expect(first.reaction.emoji).toBe('🔥');
    expect(first.reaction.avatar).toBe('fox-amber');
    expect(room.chat).toHaveLength(0);
    expect(() => store.addReaction({ roomId: room.id, socketId: 'host', emoji: '🔥' })).toThrow('слишком быстро');
    clock += 401;
    expect(() => store.addReaction({ roomId: room.id, socketId: 'host', emoji: '💣' })).toThrow('Такой реакции нет');
    expect(store.addReaction({ roomId: room.id, socketId: 'host', emoji: '😂' }).reaction.name).toBe('Host');
  });
});

describe('late joiner', () => {
  test('snapshot position includes the time played since the last action', () => {
    let clock = 1000;
    const store = createRoomStore({ now: () => clock, roomIdFactory: () => 'LATE01' });
    const { room } = store.createRoom({ socketId: 'host', name: 'A', url: 'https://youtu.be/aqz-KE-bpKQ' });
    store.setPlayback({ roomId: room.id, socketId: 'host', action: { type: 'play', position: 4, duration: 100 } });
    clock += 12_000;
    expect(store.snapshot(room).playback.position).toBe(16);
  });
});

describe('active rooms and cleanup', () => {
  test('lists occupied rooms and forgets finished videos', () => {
    let next = 0;
    const store = createRoomStore({ roomIdFactory: () => `ACT00${++next}` });
    const { room, item } = store.createRoom({ socketId: 'host', name: 'A', url: 'https://youtu.be/aqz-KE-bpKQ' });
    expect(store.activeRooms()).toMatchObject([{ id: room.id, users: 1 }]);
    expect(store.neededUrls().has(item.url)).toBe(true);
    store.setPlayback({ roomId: room.id, socketId: 'host', action: { type: 'ended', position: 10, duration: 10 } });
    expect(store.neededUrls().has(item.url)).toBe(false);
    store.leaveRoom('host');
    expect(store.activeRooms()).toEqual([]);
  });
});

describe('host rights and queue lock', () => {
  const setup = () => {
    const store = createRoomStore({ roomIdFactory: () => 'HOST01' });
    const { room } = store.createRoom({ socketId: 'a', name: 'A', url: 'https://youtu.be/aqz-KE-bpKQ' });
    store.joinRoom({ roomId: room.id, socketId: 'b', name: 'B' });
    return { store, room };
  };

  test('only the host can give the room away, and the old token stops working', () => {
    const { store, room } = setup();
    const oldToken = room.hostToken;
    expect(() => store.transferHost({ roomId: room.id, socketId: 'b', targetId: 'b' })).toThrow(RoomError);
    store.transferHost({ roomId: room.id, socketId: 'a', targetId: 'b' });
    expect(room.hostId).toBe('b');
    store.joinRoom({ roomId: room.id, socketId: 'c', name: 'C', hostToken: oldToken });
    expect(room.hostId).toBe('b');
  });

  test('guests add videos until the host locks the queue', () => {
    const { store, room } = setup();
    const add = () => store.addQueueItem({ roomId: room.id, socketId: 'b', url: 'https://youtu.be/dQw4w9WgXcQ' });
    add();
    expect(() => store.setGuestsCanAdd({ roomId: room.id, socketId: 'b', allowed: false })).toThrow(RoomError);
    store.setGuestsCanAdd({ roomId: room.id, socketId: 'a', allowed: false });
    expect(add).toThrow(RoomError);
  });

  test('only the current and the next video are downloaded', () => {
    const { store, room } = setup();
    for (const id of ['dQw4w9WgXcQ', '9bZkp7q19f0', 'M7lc1UVf-VE']) {
      store.addQueueItem({ roomId: room.id, socketId: 'a', url: `https://youtu.be/${id}` });
    }
    expect(store.neededUrls().size).toBe(2);
  });
});

describe('player choice', () => {
  test('youtube rooms do not ask the server to download youtube videos', () => {
    const store = createRoomStore({ roomIdFactory: () => 'PLAY01' });
    const { room } = store.createRoom({ socketId: 'host', name: 'A', url: 'https://youtu.be/aqz-KE-bpKQ', player: 'youtube' });
    expect(store.snapshot(room).player).toBe('youtube');
    expect(store.neededUrls().size).toBe(0);
  });
});
