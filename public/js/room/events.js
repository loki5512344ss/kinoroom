import { clearHostToken, setHostToken, state } from '../core/state.js';
import { socket } from '../core/socket.js';
import { showToast } from '../core/utils.js';
import { applyProfile } from '../home/account.js';
import { isHost, rejoinCurrentRoom } from './session.js';
import { renderPeople, appendChatMessage, renderQueue } from './panel.js';
import { renderMembers } from './people.js';
import { clearPlayer, loadItem, applyPlayback } from './playback.js';
import { updatePlayButton, updateNowPlaying, updateRoomMeta, updateControls, updateConnection } from './controls.js';

export function socketOpenHandler() {
  if (state.room && !state.joining && !state.reconnecting) void rejoinCurrentRoom();
}

export function socketStatusHandler(status) {
  state.online = status === 'online';
  updateConnection(status);
  updateControls();
  if (status === 'offline' && state.room && !state.offlineNotified) {
    state.offlineNotified = true;
    showToast('Связь потеряна. Переподключаюсь…');
  }
  if (status === 'online') state.offlineNotified = false;
}

export function handleServerMessage(message) {
  if (!message || typeof message.type !== 'string') return;
  switch (message.type) {
    case 'hello':
      state.selfId = message.selfId || state.selfId;
      applyProfile(message.profile);
      break;
    case 'room:users': {
      if (!state.room) break;
      const wasHost = isHost();
      state.room.users = message.users || [];
      state.room.hostId = message.hostId || null;
      renderPeople();
      renderMembers();
      // The queue buttons depend on who leads.
      if (wasHost !== isHost()) renderQueue();
      updateRoomMeta();
      updateControls();
      if (wasHost && !isHost()) clearHostToken(state.room.id);
      if (!wasHost && isHost()) showToast('Теперь ты ведущий комнаты.');
      break;
    }
    case 'room:host-token':
      setHostToken(message.roomId, message.hostToken);
      break;
    case 'room:settings':
      if (!state.room) break;
      state.room.guestsCanAdd = message.guestsCanAdd;
      renderMembers();
      updateControls();
      break;
    case 'queue:snapshot': {
      if (!state.room) break;
      applyQueueSnapshot(message);
      break;
    }
    case 'room:playback': {
      if (!state.room) break;
      if (message.currentId && message.currentId !== state.room.currentId) break;
      state.room.playback = message.playback;
      state.playbackReceivedAt = Date.now();
      state.pendingPlayback = message.playback;
      if (isHost()) {
        state.playing = Boolean(message.playback.playing);
        updatePlayButton();
        updateControls();
      } else {
        applyPlayback(message.playback, false);
        updateControls();
      }
      break;
    }
    case 'chat:new': {
      if (!state.room) break;
      appendChatMessage(message.message);
      break;
    }
    case 'error':
      showToast(message.error || 'Ошибка сервера.', true);
      break;
    default:
      break;
  }
}

export function applyQueueSnapshot(message) {
  if (!state.room) return;
  const previousUid = state.room.currentId;
  state.room.queue = message.queue || [];
  state.room.currentId = message.currentId || null;
  const item = state.room.queue.find((entry) => entry.uid === state.room.currentId) || null;
  state.currentItem = item;
  renderQueue();
  updateRoomMeta();

  if (message.currentId !== previousUid) {
    const reset = {
      playing: false,
      position: 0,
      rate: 1,
      duration: Number(item?.duration) || 0,
      updatedAt: Date.now(),
    };
    state.room.playback = reset;
    state.pendingPlayback = reset;
    state.playbackReceivedAt = Date.now();
    state.playing = false;
    if (item) loadItem(item, reset);
    else clearPlayer();
  } else {
    updateNowPlaying(item);
    updateControls();
  }
}

export function setupSocket() {
  socket.onMessage = handleServerMessage;
  socket.onOpen = socketOpenHandler;
  socket.onStatus = socketStatusHandler;
  updateConnection(socket.status);
  socket.connect().catch(() => {});
}
