import { createPlayer } from '/js/player/index.js';
import { dom } from '../core/dom.js';
import { state } from '../core/state.js';
import { socket } from '../core/socket.js';
import { showToast } from '../core/utils.js';
import { isHost } from './session.js';
import { applyVolume, updatePlayButton, updateProgress, updateNowPlaying, updateControls, emitPlayer, seekTo } from './controls.js';

export function destroyPlayer() {
  state.playerSeq += 1;
  clearTimeout(state.playCheckTimer);
  state.playCheckTimer = null;
  clearTimeout(state.nativeCheckTimer);
  try {
    state.player?.destroy?.();
  } catch {
    // Player already gone.
  }
  state.player = null;
  state.playerReady = false;
  state.playing = false;
  state.seeking = false;
  state.sponsorSegments = [];
  state.skippedSegments.clear();
  dom.sponsorBadge.hidden = true;
  dom.tapToSync.hidden = true;
  updatePlayButton();
}

export function clearPlayer() {
  destroyPlayer();
  state.currentItem = null;
  state.pendingPlayback = null;
  dom.playerMount.replaceChildren();
  dom.playerLoading.hidden = true;
  dom.playerNotice.hidden = true;
  dom.playerShell.dataset.state = 'empty';
  updateNowPlaying(null);
  updateControls();
}

export async function loadItem(item, playback) {
  destroyPlayer();
  state.currentItem = item;
  state.playerError = null;
  state.sponsorSegments = [];
  state.skippedSegments.clear();
  dom.sponsorBadge.hidden = true;
  dom.playerLoading.hidden = false;
  setLoadingText('Загружаем видео');
  dom.tapToSync.hidden = true;
  dom.playerNotice.hidden = true;
  dom.playerShell.dataset.state = 'loading';
  updateNowPlaying(item);
  updateControls();

  const sequence = state.playerSeq;
  if (item.provider === 'youtube') void loadSponsorSegments(item, sequence);

  try {
    const adapter = await createPlayer({
      mount: dom.playerMount,
      item,
      onEvent: (event) => handlePlayerEvent(sequence, event),
      isStale: () => sequence !== state.playerSeq,
      embed: state.room?.player === 'youtube',
    });

    if (sequence !== state.playerSeq || state.currentItem?.uid !== item.uid) {
      adapter.destroy?.();
      return;
    }

    state.player = adapter;
    state.playerReady = true;
    state.playerError = null;
    dom.playerLoading.hidden = true;
    dom.playerShell.dataset.state = 'ready';
    dom.tapToSync.hidden = true;
    dom.pipBtn.hidden = !adapter.supportsPip;
    applyVolume();
    adapter.setCaptions?.(state.captions);
    const latestPlayback = state.pendingPlayback || playback;
    applyPlayback(latestPlayback, true);
    updateProgress();
    updateControls();

    if (isHost() && item.synced) {
      emitPlayer({ type: 'duration', position: adapter.getTime(), duration: adapter.getDuration() });
    }
  } catch (error) {
    if (sequence !== state.playerSeq) return;
    showPlayerError(error.message || 'Плеер не загрузился.');
  }
}

export function handlePlayerEvent(sequence, event) {
  if (sequence !== state.playerSeq) return;
  if (event.type === 'progress') {
    setLoadingText('Готовим видео, это несколько секунд');
    return;
  }
  if (event.type === 'ready') {
    dom.tapToSync.hidden = true;
    return;
  }
  if (event.type === 'state') {
    if (event.playing) dom.tapToSync.hidden = true;
    if (!isHost()) {
      state.playing = Boolean(event.playing);
      updatePlayButton();
    }
    // Wait out the brief pauses that seeking and loading produce.
    clearTimeout(state.nativeCheckTimer);
    state.nativeCheckTimer = setTimeout(reconcileNativeState, 600);
    return;
  }
  if (event.type === 'ended') {
    handleEnded();
    return;
  }
  if (event.type === 'error') {
    const item = state.currentItem;
    if (item && item.provider !== 'direct' && state.player?.type !== 'youtube' && state.playerReady && Date.now() - (state.reloadedAt || 0) > 60_000) {
      state.reloadedAt = Date.now();
      void loadItem(item, state.room.playback);
      return;
    }
    showPlayerError(event.message || 'Плеер не смог открыть видео.');
  }
}

// The video can be started or stopped past our buttons: a click inside the
// YouTube frame, media keys, picture-in-picture. The host's choice is shared,
// a guest is put back in step with the room.
export function reconcileNativeState() {
  const playback = state.room?.playback;
  if (!playback || !state.playerReady || !state.currentItem?.synced || !dom.tapToSync.hidden) return;
  const playing = Boolean(state.player.isPlaying?.());
  if (playing === Boolean(playback.playing)) return;
  const duration = getDuration();
  if (!playing && duration > 0 && (Number(state.player.getTime?.()) || 0) >= duration - 1) return;
  if (isHost()) {
    state.playing = playing;
    updatePlayButton();
    emitPlayer({ type: playing ? 'play' : 'pause' });
    return;
  }
  showToast('Play и пауза — у ведущего комнаты.');
  applyPlayback(playback);
}

export function setLoadingText(text) {
  dom.playerLoading.querySelector('.loading-text').textContent = text;
}

export function showPlayerError(message) {
  state.playerError = message;
  state.playerReady = false;
  dom.playerLoading.hidden = true;
  dom.playerNotice.textContent = message;
  dom.playerNotice.hidden = false;
  dom.playerShell.dataset.state = 'error';
  updateControls();
  showToast(message, true);
}

export function handleEnded() {
  if (!isHost() || !state.room || !state.currentItem) return;
  state.playing = false;
  updatePlayButton();
  const index = state.room.queue.findIndex((item) => item.uid === state.room.currentId);
  const hasNext = index >= 0 && index < state.room.queue.length - 1;
  if (hasNext) {
    socket.send('room:queue:step', { direction: 1 }).catch((error) => showToast(error.message, true));
  } else {
    emitPlayer({ type: 'ended', position: getDuration(), duration: getDuration() });
  }
}

export function getDuration() {
  const value = Number(state.player?.getDuration?.());
  if (Number.isFinite(value) && value > 0) return value;
  const roomValue = Number(state.room?.playback?.duration);
  if (Number.isFinite(roomValue) && roomValue > 0) return roomValue;
  const itemValue = Number(state.currentItem?.duration);
  return Number.isFinite(itemValue) && itemValue > 0 ? itemValue : 0;
}

export function estimatePosition(playback) {
  const base = Math.max(0, Number(playback?.position) || 0);
  const rate = Math.max(0.25, Number(playback?.rate) || 1);
  const elapsed = playback?.playing ? Math.max(0, Date.now() - state.playbackReceivedAt) / 1000 * rate : 0;
  let target = base + elapsed;
  const duration = Number(playback?.duration) || 0;
  if (duration > 0) target = Math.min(target, duration);
  return target;
}

export function applyPlayback(playback, initial = false) {
  if (!playback || !state.currentItem?.synced || !state.playerReady || !state.player) return;
  const adapter = state.player;
  const target = estimatePosition(playback);
  const local = Number(adapter.getTime?.()) || 0;
  const drift = Math.abs(local - target);
  if ((initial && target > 0.5 && drift > 1.2) || (!initial && drift > 1.5)) {
    adapter.seek(target);
  }
  adapter.setRate?.(playback.rate || 1);
  dom.rateSelect.value = String(playback.rate || 1);
  state.playing = Boolean(playback.playing);
  updatePlayButton();

  if (playback.playing) {
    Promise.resolve(adapter.play?.()).catch(() => showTapToSync());
    schedulePlayCheck();
  } else {
    adapter.pause?.();
    dom.tapToSync.hidden = true;
  }
  updateProgress();
}

export function schedulePlayCheck() {
  clearTimeout(state.playCheckTimer);
  state.playCheckTimer = setTimeout(() => {
    if (!state.playerReady || !state.player || !state.room?.playback?.playing) return;
    if (!state.player.isPlaying?.()) showTapToSync();
  }, 1800);
}

export function showTapToSync() {
  if (!state.room?.playback?.playing || !state.currentItem?.synced) return;
  dom.tapToSync.hidden = false;
}

export function tick() {
  if (state.view !== 'room' || !state.playerReady || !state.player) return;
  updateProgress();
  if (!state.currentItem?.synced || !state.room?.playback) return;
  if (isHost()) {
    maybeSkipSponsor();
    reportHostPosition(state.room.playback);
    return;
  }
  if (Date.now() - state.lastDriftCheck < 2500) return;
  state.lastDriftCheck = Date.now();
  correctDrift(state.room.playback);
}

// Guests follow the room clock, so a host who stalls has to set it back.
export function reportHostPosition(playback) {
  const adapter = state.player;
  if (!playback.playing || state.seeking || !dom.tapToSync.hidden || !adapter.isPlaying?.()) return;
  if (Date.now() - state.lastDriftCheck < 2500) return;
  // An advert in the YouTube frame reports its own length and time.
  const duration = Number(adapter.getDuration?.()) || 0;
  if (playback.duration > 0 && duration > 0 && Math.abs(duration - playback.duration) > 2) return;
  const local = Number(adapter.getTime?.()) || 0;
  if (Math.abs(local - estimatePosition(playback)) <= 1.2) return;
  state.lastDriftCheck = Date.now();
  emitPlayer({ type: 'seek', position: local });
}

export function correctDrift(playback) {
  if (!state.playerReady || !state.player || state.seeking || !playback) return;
  const adapter = state.player;
  if (adapter.isAd?.()) return;
  const local = Number(adapter.getTime?.()) || 0;
  const target = estimatePosition(playback);
  const duration = Number(adapter.getDuration?.()) || 0;
  if (playback.duration > 0 && duration > 0 && Math.abs(duration - playback.duration) > 2) {
    return;
  }
  const diff = target - local;
  if (playback.playing) {
    if (Math.abs(diff) > 1.2) adapter.seek?.(target);
    if (!adapter.isPlaying?.()) Promise.resolve(adapter.play?.()).catch(() => showTapToSync());
  } else {
    if (adapter.isPlaying?.()) adapter.pause?.();
    if (Math.abs(diff) > 1.5) adapter.seek?.(target);
  }
}

export async function loadSponsorSegments(item, sequence) {
  if (item.provider !== 'youtube') return;
  try {
    const endpoint = `/api/sponsor?videoId=${encodeURIComponent(item.id)}`;
    const response = await fetch(endpoint, { signal: AbortSignal.timeout(5000) });
    if (!response.ok) return;
    const data = await response.json();
    if (sequence !== state.playerSeq) return;
    state.sponsorSegments = Array.isArray(data)
      ? data
          .filter((entry) => Array.isArray(entry.segment) && entry.segment.length === 2)
          .map((entry) => ({ start: Number(entry.segment[0]), end: Number(entry.segment[1]), category: entry.category }))
          .filter((entry) => Number.isFinite(entry.start) && Number.isFinite(entry.end) && entry.end > entry.start)
      : [];
    state.skippedSegments.clear();
    dom.sponsorBadge.hidden = state.sponsorSegments.length === 0;
    dom.sponsorBadge.title = state.sponsorSegments.length
      ? `SponsorBlock: ${state.sponsorSegments.length} сегментов`
      : 'SponsorBlock';
  } catch {
    // SponsorBlock is optional and may be unavailable.
  }
}

export function maybeSkipSponsor() {
  if (!state.sponsorEnabled || !isHost() || !state.playerReady || !state.player) return;
  if (!state.sponsorSegments.length || !state.playing) return;
  const time = Number(state.player.getTime?.()) || 0;
  for (const segment of state.sponsorSegments) {
    const key = `${segment.start}-${segment.end}`;
    if (time >= segment.start - 0.15 && time < segment.end - 0.3 && !state.skippedSegments.has(key)) {
      state.skippedSegments.add(key);
      seekTo(segment.end + 0.05);
      showToast('SponsorBlock: спонсорская вставка пропущена.');
      break;
    }
  }
}
