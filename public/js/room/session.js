import { dom } from '../core/dom.js';
import { hostTokenFor, clearHostToken, state } from '../core/state.js';
import { socket } from '../core/socket.js';
import { showToast } from '../core/utils.js';
import { setView } from '../home/start.js';
import { updateMyProfile } from '../home/account.js';
import { renderPeople, renderChat, renderQueue } from './panel.js';
import { renderMembers } from './people.js';
import { destroyPlayer, clearPlayer, loadItem, applyPlayback } from './playback.js';
import { updateNowPlaying, updateRoomMeta, updateControls } from './controls.js';

export function isHost() {
  return Boolean(state.room && state.room.hostId === state.selfId);
}

export function selfUser() {
  return state.room?.users?.find((user) => user.id === state.selfId) || null;
}

export function currentHost() {
  return state.room?.users?.find((user) => user.id === state.room.hostId) || null;
}

export function applySnapshot(snapshot) {
  const previousUid = state.currentItem?.uid || null;
  state.room = snapshot;
  state.selfId = snapshot.selfId || state.selfId;
  state.pendingPlayback = snapshot.playback;
  state.playbackReceivedAt = Date.now();
  state.playing = Boolean(snapshot.playback?.playing);
  state.pendingRoomCode = null;
  const item = snapshot.queue.find((entry) => entry.uid === snapshot.currentId) || null;
  state.currentItem = item;

  setView('room');
  updateMyProfile();
  renderPeople();
  renderMembers();
  renderQueue();
  renderChat(snapshot.chat || [], true);
  updateRoomMeta();
  updateNowPlaying(item);
  updateControls();

  if (!item) {
    clearPlayer();
  } else if (item.uid !== previousUid || !state.player) {
    loadItem(item, snapshot.playback);
  } else {
    applyPlayback(snapshot.playback, true);
  }

  history.replaceState(null, '', `${location.pathname}${location.search}#room=${snapshot.id}`);
}

export function clearHash() {
  history.replaceState(null, '', `${location.pathname}${location.search}`);
}

export function inviteLink() {
  const base = state.publicUrl ? `${state.publicUrl}/` : `${location.origin}${location.pathname}`;
  return state.room ? `${base}#room=${state.room.id}` : location.href;
}

export function openInviteDialog() {
  if (!state.room) return;
  dom.inviteLink.value = inviteLink();
  dom.shareBtn.hidden = !navigator.share;
  if (!dom.inviteDialog.open) dom.inviteDialog.showModal();
}

export async function joinRoom(code, { silent = false } = {}) {
  if (state.joining) return null;
  state.joining = true;
  try {
    await socket.connect();
    const response = await socket.send('room:join', {
      roomId: code,
      hostToken: hostTokenFor(code),
    });
    applySnapshot(response.snapshot);
    if (!silent) showToast('Ты в комнате.', false);
    return response;
  } finally {
    state.joining = false;
  }
}

export async function rejoinCurrentRoom() {
  if (!state.room || state.reconnecting) return;
  state.reconnecting = true;
  const code = state.room.id;
  try {
    await joinRoom(code, { silent: true });
    showToast('Снова на связи.');
    state.offlineNotified = false;
  } catch (error) {
    if (error.code === 'room_not_found') {
      showToast('Комната уже закрылась.', true);
      clearHostToken(code);
      leaveLocal();
      clearHash();
    } else {
      showToast('Не удалось вернуться в комнату. Попробуй обновить страницу.', true);
    }
  } finally {
    state.reconnecting = false;
  }
}

export function leaveLocal() {
  destroyPlayer();
  state.room = null;
  state.currentItem = null;
  state.selfId = null;
  state.pendingPlayback = null;
  state.pendingRoomCode = null;
  state.playerError = null;
  dom.messages.replaceChildren();
  dom.queueList.replaceChildren();
  dom.peopleList.replaceChildren();
  dom.chatCount.textContent = '0';
  dom.queueCount.textContent = '0';
  dom.playerMount.replaceChildren();
  dom.playerLoading.hidden = true;
  dom.playerNotice.hidden = true;
  dom.tapToSync.hidden = true;
  dom.playerShell.dataset.state = 'empty';
  if (dom.membersDialog.open) dom.membersDialog.close();
  state.view = '';
  setView('home');
  updateMyProfile();
}

export async function leaveToHome() {
  const hadRoom = Boolean(state.room);
  const roomId = state.room?.id;
  if (roomId) clearHostToken(roomId);
  if (hadRoom && socket.status === 'online') {
    try {
      await socket.send('room:leave', {}, 3000);
    } catch {
      // Closing the tab also removes the participant.
    }
  }
  leaveLocal();
  clearHash();
}

export function readRoomCode() {
  const raw = location.hash.replace(/^#/, '');
  if (!raw) return '';
  const params = new URLSearchParams(raw);
  const code = (params.get('room') || '').toUpperCase();
  return /^[A-Z0-9]{6}$/.test(code) ? code : '';
}

export async function enterRoomFromHash(code) {
  if (state.room?.id === code) {
    setView('room');
    return;
  }
  state.pendingRoomCode = code;
  try {
    await joinRoom(code, { silent: true });
    showToast('Ты в комнате.');
  } catch (error) {
    if (error.code === 'room_not_found') {
      showToast('Комната не найдена или уже закрыта.', true);
      clearHostToken(code);
      leaveLocal();
      clearHash();
    } else {
      showToast(error.message || 'Не удалось подключиться. Проверь связь.', true);
    }
  }
}

export function route() {
  const code = readRoomCode();
  if (code) {
    void enterRoomFromHash(code);
    return;
  }
  if (state.room) {
    void leaveToHome();
    return;
  }
  setView('home');
  updateMyProfile();
}
