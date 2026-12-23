import { parseVideoUrl } from '/shared/providers.js';
import { dom } from '../core/dom.js';
import { STORAGE, storageGet, storageSet, setHostToken, state } from '../core/state.js';
import { socket } from '../core/socket.js';
import { showToast } from '../core/utils.js';
import { refreshRooms, saveRecent, renderRecent } from './lists.js';
import { applySnapshot } from '../room/session.js';

export function setStartError(message) {
  dom.startError.textContent = message;
  dom.startError.hidden = false;
}

export function setStartBusy(busy) {
  dom.startBtn.disabled = busy;
  const label = dom.startBtn.querySelector('span');
  if (label) label.textContent = busy ? 'Открываем…' : 'Смотреть';
}

export async function handleStart(event) {
  event.preventDefault();
  dom.startError.hidden = true;
  const raw = dom.videoUrl.value.trim();
  let parsed = null;
  if (raw) {
    parsed = parseVideoUrl(raw);
    if (!parsed) {
      setStartError('Не понял ссылку. Поддерживаются YouTube, Vimeo, Rutube, VK, OK, Archive и прямые MP4/HLS.');
      return;
    }
  }
  setStartBusy(true);
  try {
    await socket.connect();
    const response = await socket.send('room:create', { url: raw, player: dom.startForm.elements.player.value });
    storageSet(STORAGE.player, dom.startForm.elements.player.value);
    setHostToken(response.roomId, response.hostToken);
    applySnapshot(response.snapshot);
    if (parsed) saveRecent(parsed);
    if (dom.startForm.contains(document.activeElement)) document.activeElement.blur();
  } catch (error) {
    setStartError(error.message || 'Не удалось создать комнату.');
  } finally {
    setStartBusy(false);
  }
}

export function setupHome() {
  dom.startForm.elements.player.value = storageGet(STORAGE.player, 'server') === 'youtube' ? 'youtube' : 'server';
  dom.videoUrl.addEventListener('input', () => {
    dom.startError.hidden = true;
  });
  dom.startForm.addEventListener('submit', handleStart);
  dom.pasteBtn.addEventListener('click', async () => {
    try {
      const text = await navigator.clipboard.readText();
      if (text.trim()) {
        dom.videoUrl.value = text.trim();
        dom.videoUrl.focus();
        dom.startError.hidden = true;
      }
    } catch {
      showToast('Браузер не дал доступ к буферу. Вставь ссылку вручную.', true);
    }
  });
  dom.clearRecentBtn.addEventListener('click', () => {
    state.recent = [];
    storageSet(STORAGE.recent, '[]');
    renderRecent();
    showToast('История очищена.');
  });
}

export function setView(view) {
  const changed = state.view !== view;
  state.view = view;
  dom.homeView.hidden = view !== 'home';
  dom.roomView.hidden = view !== 'room';
  document.body.dataset.view = view;
  if (view === 'home') void refreshRooms();
  if (view === 'home') document.title = 'Смотреть вместе';
  if (changed) window.scrollTo({ top: 0, behavior: 'auto' });
}
