import { dom } from '../core/dom.js';
import { STORAGE, storageSet, state } from '../core/state.js';
import { plural } from '../core/utils.js';
import { enterRoomFromHash } from '../room/session.js';

export async function refreshRooms() {
  if (state.view !== 'home' || document.hidden) return;
  let rooms = [];
  try {
    const response = await fetch('/api/rooms', { cache: 'no-store' });
    if (response.ok) rooms = await response.json();
  } catch {
    // The next poll retries.
  }
  // Do not rebuild an unchanged list: it would steal keyboard focus.
  const signature = JSON.stringify(rooms);
  if (signature === state.roomsSignature) return;
  state.roomsSignature = signature;
  dom.activeSection.hidden = !rooms.length;
  dom.activeList.replaceChildren(...rooms.map(roomCard));
}

export function roomCard(room) {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'recent-card';
  const thumb = document.createElement('span');
  thumb.className = 'recent-thumb';
  if (room.thumbnail) {
    const img = document.createElement('img');
    img.src = room.thumbnail;
    img.alt = '';
    img.referrerPolicy = 'no-referrer';
    img.addEventListener('error', () => img.remove());
    thumb.append(img);
  }
  const copy = document.createElement('span');
  copy.className = 'recent-copy';
  const title = document.createElement('strong');
  title.textContent = room.title || 'Видео ещё не выбрано';
  const count = document.createElement('small');
  count.textContent = `${room.users} ${plural(room.users, 'зритель', 'зрителя', 'зрителей')}`;
  copy.append(title, count);
  button.append(thumb, copy);
  button.addEventListener('click', () => void enterRoomFromHash(room.id));
  return button;
}

export function renameRecent(item) {
  const entry = state.recent.find((recent) => recent.url === item.url);
  if (!entry || !item.title || entry.title === item.title) return;
  entry.title = item.title;
  entry.thumbnail = item.thumbnail || entry.thumbnail;
  storageSet(STORAGE.recent, JSON.stringify(state.recent));
  renderRecent();
}

export function saveRecent(item) {
  if (!item?.url) return;
  const entry = {
    url: item.url,
    title: item.title || (item.id ? `${item.providerLabel} · ${item.id}` : item.providerLabel),
    provider: item.providerLabel,
    providerShort: item.providerShort,
    thumbnail: item.thumbnail || '',
  };
  state.recent = [entry, ...state.recent.filter((entry) => entry.url !== item.url)].slice(0, 6);
  storageSet(STORAGE.recent, JSON.stringify(state.recent));
  renderRecent();
}

export function renderRecent() {
  dom.recentList.replaceChildren();
  if (!state.recent.length) {
    dom.recentSection.hidden = true;
    return;
  }
  dom.recentSection.hidden = false;
  for (const item of state.recent) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'recent-card';
    button.title = item.title || item.url;
    const thumb = document.createElement('span');
    thumb.className = 'recent-thumb';
    if (item.thumbnail) {
      const img = document.createElement('img');
      img.src = item.thumbnail;
      img.alt = '';
      img.loading = 'lazy';
      img.referrerPolicy = 'no-referrer';
      img.addEventListener('error', () => {
        img.remove();
        thumb.textContent = item.providerShort || '—';
      });
      thumb.append(img);
    } else {
      thumb.textContent = item.providerShort || '—';
    }
    const copy = document.createElement('span');
    copy.className = 'recent-copy';
    const title = document.createElement('strong');
    title.textContent = item.title || item.url;
    copy.append(title);
    button.append(thumb, copy);
    button.addEventListener('click', () => {
      dom.videoUrl.value = item.url;
      dom.videoUrl.focus();
      dom.startError.hidden = true;
      window.scrollTo({ top: 0, behavior: 'smooth' });
    });
    dom.recentList.append(button);
  }
}
