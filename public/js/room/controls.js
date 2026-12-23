import { dom } from '../core/dom.js';
import { STORAGE, storageSet, state } from '../core/state.js';
import { socket } from '../core/socket.js';
import { formatTime, showToast } from '../core/utils.js';
import { renameRecent } from '../home/lists.js';
import { updateMyProfile } from '../home/account.js';
import { isHost, currentHost } from './session.js';
import { getDuration, showTapToSync } from './playback.js';

export function applyVolume() {
  const effective = state.muted ? 0 : state.volume;
  state.player?.setVolume?.(effective);
  state.player?.setMuted?.(state.muted || effective === 0);
  dom.playerShell.dataset.muted = String(state.muted || effective === 0);
  dom.volumeBar.value = String(effective);
  dom.volumeBar.style.setProperty('--progress', `${Math.round(effective * 100)}%`);
}

export function updatePlayButton() {
  dom.playerShell.dataset.playing = String(state.playing);
  dom.playBtn.setAttribute('aria-label', state.playing ? 'Пауза' : 'Play');
  dom.playBtn.title = state.playing ? 'Пауза' : 'Play';
}

export function updateProgress() {
  if (!state.playerReady || !state.player || state.seeking) return;
  const duration = getDuration();
  const current = Math.max(0, Number(state.player.getTime?.()) || 0);
  const position = duration > 0 ? Math.min(1000, (current / duration) * 1000) : 0;
  dom.seekBar.value = String(position);
  dom.seekBar.style.setProperty('--progress', `${position / 10}%`);
  dom.currentTime.textContent = formatTime(current);
  dom.durationLabel.textContent = formatTime(duration);
  dom.sponsorBadge.hidden = state.sponsorSegments.length === 0;
}

export function updateNowPlaying(item) {
  dom.nowTitle.textContent = item?.title || (item ? item.providerLabel : 'Добавь видео в очередь');
  dom.playerNotice.hidden = !state.playerError;
  document.title = item?.title || 'Смотреть вместе';
  if (item) renameRecent(item);
}

export function updateRoomMeta() {
  if (!state.room) return;
  dom.chatCount.textContent = String(state.room.chat.length);
  dom.queueCount.textContent = String(state.room.queue.length);
  updateMyProfile();
}

export function updateControls() {
  const host = isHost();
  const item = state.currentItem;
  const canControl = Boolean(host && item?.synced && state.playerReady && state.online);
  dom.playBtn.disabled = !canControl;
  dom.seekBar.disabled = !canControl;
  dom.backBtn.disabled = !canControl;
  dom.forwardBtn.disabled = !canControl;
  dom.rateSelect.disabled = !canControl;
  dom.sponsorToggle.disabled = !host;
  dom.sponsorToggle.checked = state.sponsorEnabled;
  dom.sponsorToggle.closest('.switch-row')?.classList.toggle('is-disabled', !host);
  dom.playerShell.dataset.unsynced = String(Boolean(item && !item.synced));
  dom.playerShell.dataset.playing = String(state.playing);
  dom.playerShell.dataset.muted = String(state.muted || state.volume === 0);
  dom.pipBtn.hidden = !state.player?.supportsPip;

  if (item && !state.online) {
    dom.hostHint.textContent = 'Нет связи';
  } else if (item && !host) {
    const hostUser = currentHost();
    dom.hostHint.textContent = hostUser ? `Управляет ${hostUser.name}` : '';
  } else {
    dom.hostHint.textContent = '';
  }
  dom.hostHint.classList.toggle('is-host', host);
  dom.sendBtn.disabled = !state.online;
  const locked = !host && state.room?.guestsCanAdd === false;
  dom.queueInput.disabled = !state.room || locked;
  dom.queueForm.querySelector('button').disabled = locked;
  dom.queueInput.placeholder = locked ? 'Добавляет только ведущий' : 'Ещё одна ссылка…';
  updateCaptionsButton();
  dom.playBtn.title = host ? 'Play / пауза' : 'Управляет ведущий';

  if (state.room?.playback) {
    dom.rateSelect.value = String(state.room.playback.rate || 1);
  }
}

export function updateCaptionsButton() {
  dom.captionsBtn.hidden = !state.player?.setCaptions;
  dom.captionsBtn.setAttribute('aria-pressed', String(state.captions));
}

// Each viewer chooses captions for themselves.
export function toggleCaptions() {
  state.captions = !state.captions;
  storageSet(STORAGE.captions, String(state.captions));
  state.player?.setCaptions?.(state.captions);
  updateCaptionsButton();
}

export function updateConnection(status) {
  dom.connection.hidden = !(status === 'offline' && state.room);
}

export function emitPlayer(action) {
  if (!isHost() || !state.currentItem?.synced || !state.playerReady || !state.player) return;
  const payload = {
    type: action.type,
    position: Number.isFinite(action.position) ? action.position : Number(state.player.getTime?.()) || 0,
    duration: Number.isFinite(action.duration) ? action.duration : getDuration(),
    rate: Number.isFinite(action.rate) ? action.rate : Number(dom.rateSelect.value) || 1,
  };
  state.room.playback = { ...state.room.playback, ...payload, updatedAt: Date.now() };
  state.playbackReceivedAt = Date.now();
  socket.send('room:player', { action: payload }).catch((error) => {
    if (state.online) showToast(error.message, true);
  });
}

export function togglePlayback() {
  if (!isHost()) {
    showToast('Play и пауза — у ведущего комнаты.');
    return;
  }
  if (!state.currentItem?.synced) {
    showToast('Это видео нельзя запустить.');
    return;
  }
  if (!state.playerReady || !state.player) {
    showToast('Плеер ещё загружается.');
    return;
  }
  const next = !state.playing;
  state.playing = next;
  updatePlayButton();
  if (next) {
    Promise.resolve(state.player.play?.()).catch(() => {
      state.playing = false;
      updatePlayButton();
      showTapToSync();
    });
  } else {
    state.player.pause?.();
  }
  emitPlayer({ type: next ? 'play' : 'pause', position: state.player.getTime?.(), rate: Number(dom.rateSelect.value) || 1 });
}

export function seekTo(seconds) {
  if (!isHost() || !state.currentItem?.synced || !state.playerReady || !state.player) return;
  const duration = getDuration();
  const target = Math.max(0, Math.min(Number(seconds) || 0, duration || Number(seconds) || 0));
  state.player.seek?.(target);
  state.room.playback.position = target;
  state.playbackReceivedAt = Date.now();
  emitPlayer({ type: 'seek', position: target, rate: Number(dom.rateSelect.value) || 1 });
  updateProgress();
}

export function step(direction) {
  if (!isHost()) {
    showToast('Видео переключает ведущий комнаты.');
    return;
  }
  socket.send('room:queue:step', { direction }).catch((error) => showToast(error.message, true));
}

export function toggleMute() {
  if (state.muted || state.volume < 0.01) {
    state.muted = false;
    if (state.volume < 0.01) state.volume = 0.8;
  } else {
    state.muted = true;
  }
  storageSet(STORAGE.volume, String(state.volume));
  storageSet(STORAGE.muted, String(state.muted));
  applyVolume();
}

export function setVolume(value) {
  state.volume = Math.max(0, Math.min(1, Number(value) || 0));
  state.muted = state.volume === 0;
  storageSet(STORAGE.volume, String(state.volume));
  storageSet(STORAGE.muted, String(state.muted));
  applyVolume();
}

export function setRate(value) {
  if (!isHost()) {
    dom.rateSelect.value = String(state.room?.playback?.rate || 1);
    showToast('Скорость меняет ведущий.');
    return;
  }
  const rate = Math.max(0.25, Math.min(2, Number(value) || 1));
  state.player?.setRate?.(rate);
  emitPlayer({ type: 'rate', rate, position: state.player?.getTime?.() });
}

export function toggleFullscreen() {
  if (document.fullscreenElement) {
    document.exitFullscreen?.().catch(() => {});
  } else {
    dom.playerShell.requestFullscreen?.().catch(() => showToast('Браузер не дал открыть полноэкранный режим.', true));
  }
}
