import { parseVideoUrl } from '/shared/providers.js';
import { dom } from '../core/dom.js';
import { state } from '../core/state.js';
import { socket } from '../core/socket.js';
import { clockTime, icon, showToast } from '../core/utils.js';
import { saveRecent } from '../home/lists.js';
import { paintAvatar, updateMyProfile } from '../home/account.js';
import { isHost } from './session.js';
import { updateControls } from './controls.js';

export function renderPeople() {
  dom.peopleList.replaceChildren();
  if (!state.room) return;
  const users = state.room.users || [];
  for (const user of users.slice(0, 4)) {
    const avatar = document.createElement('span');
    avatar.className = 'avatar';
    paintAvatar(avatar, user.name, user.avatar || '');
    avatar.title = `${user.name}${user.isHost ? ' · ведущий' : ''}`;
    dom.peopleList.append(avatar);
  }
  if (users.length > 4) {
    const more = document.createElement('span');
    more.className = 'people-more';
    more.textContent = `+${users.length - 4}`;
    more.title = users.slice(4).map((user) => user.name).join(', ');
    dom.peopleList.append(more);
  }
  updateMyProfile();
}

export function isNearBottom(element) {
  return element.scrollHeight - element.scrollTop - element.clientHeight < 90;
}

export function appendChatMessage(message, { scroll = true, track = true } = {}) {
  if (!message || !message.id) return false;
  if (state.messagesSeen?.has(message.id)) return false;
  if (!state.messagesSeen) state.messagesSeen = new Set();
  state.messagesSeen.add(message.id);
  dom.messages.querySelector('.chat-empty')?.remove();

  if (track && state.room && !state.room.chat.some((entry) => entry.id === message.id)) {
    state.room.chat.push(message);
    if (state.room.chat.length > 100) state.room.chat.splice(0, state.room.chat.length - 100);
    dom.chatCount.textContent = String(state.room.chat.length);
  }

  const nearBottom = isNearBottom(dom.messages);
  const wrapper = document.createElement('div');
  wrapper.className = `message${message.system ? ' is-system' : ''}${message.userId === state.selfId ? ' is-mine' : ''}`;

  if (message.system) {
    const text = document.createElement('span');
    text.className = 'system-text';
    text.textContent = message.text;
    wrapper.append(text);
  } else {
    const avatar = document.createElement('span');
    avatar.className = 'avatar';
    paintAvatar(avatar, message.name, message.avatar || '');
    avatar.title = message.name;
    const body = document.createElement('div');
    body.className = 'message-body';
    const head = document.createElement('div');
    head.className = 'message-head';
    const name = document.createElement('strong');
    name.textContent = message.name;
    const time = document.createElement('time');
    time.dateTime = new Date(message.at).toISOString();
    time.textContent = clockTime(message.at);
    head.append(name, time);
    const text = document.createElement('p');
    text.className = 'message-text';
    text.textContent = message.text;
    body.append(head, text);
    wrapper.append(avatar, body);
  }

  dom.messages.append(wrapper);
  const rendered = dom.messages.querySelectorAll('.message');
  if (rendered.length > 100) rendered[0].remove();
  if (scroll && (nearBottom || message.userId === state.selfId)) {
    dom.messages.scrollTop = dom.messages.scrollHeight;
  }
  return true;
}

export function renderChat(messages, replace = false) {
  if (replace) {
    dom.messages.replaceChildren();
    state.messagesSeen = new Set();
    if (state.room) state.room.chat = messages.slice();
  }
  for (const message of messages) appendChatMessage(message, { scroll: false, track: false });
  if (!messages.length) {
    const empty = document.createElement('div');
    empty.className = 'chat-empty';
    const title = document.createElement('strong');
    title.textContent = 'Сообщений пока нет';
    empty.append(title);
    dom.messages.append(empty);
  }
  dom.chatCount.textContent = String(state.room?.chat?.length || 0);
  dom.messages.scrollTop = dom.messages.scrollHeight;
}

export function renderQueue() {
  dom.queueList.replaceChildren();
  const queue = state.room?.queue || [];
  dom.queueCount.textContent = String(queue.length);
  if (!queue.length) {
    const empty = document.createElement('div');
    empty.className = 'queue-empty';
    const title = document.createElement('strong');
    title.textContent = 'Очередь пустая';
    const hint = document.createElement('span');
    hint.textContent = 'Вставь ссылку ниже — видео появится у всех участников.';
    empty.append(title, hint);
    dom.queueList.append(empty);
    updateControls();
    return;
  }

  for (const item of queue) {
    const row = document.createElement('div');
    row.className = `queue-item${item.uid === state.room?.currentId ? ' is-current' : ''}`;

    const select = document.createElement('button');
    select.type = 'button';
    select.className = 'queue-select';
    select.disabled = !isHost();
    select.title = item.uid === state.room?.currentId ? 'Сейчас играет' : 'Включить это видео';
    if (item.uid === state.room?.currentId) select.setAttribute('aria-current', 'true');
    select.addEventListener('click', () => {
      if (!isHost()) {
        showToast('Видео переключает ведущий комнаты.');
        return;
      }
      if (item.uid === state.room?.currentId) return;
      socket.send('room:queue:select', { itemId: item.uid }).catch((error) => showToast(error.message, true));
    });

    const thumb = document.createElement('span');
    thumb.className = 'queue-thumb';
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
    copy.className = 'queue-copy';
    const title = document.createElement('strong');
    title.textContent = item.title || item.url;
    const meta = document.createElement('small');
    meta.textContent = item.uid === state.room?.currentId ? 'Сейчас играет' : item.providerLabel;
    copy.append(title, meta);
    select.append(thumb, copy);
    row.append(select);

    if (isHost()) {
      const tools = document.createElement('span');
      tools.className = 'queue-tools';
      const index = queue.indexOf(item);
      const move = (toIndex) => {
        socket
          .send('room:queue:move', { itemId: item.uid, toIndex })
          .catch((error) => showToast(error.message, true));
      };
      const up = document.createElement('button');
      up.type = 'button';
      up.className = 'queue-move';
      up.title = 'Выше в очереди';
      up.setAttribute('aria-label', `Поднять ${item.title} выше`);
      up.disabled = index === 0;
      up.append(icon('chevron-up'));
      up.addEventListener('click', (event) => {
        event.stopPropagation();
        if (index > 0) move(index - 1);
      });

      const down = document.createElement('button');
      down.type = 'button';
      down.className = 'queue-move';
      down.title = 'Ниже в очереди';
      down.setAttribute('aria-label', `Опустить ${item.title} ниже`);
      down.disabled = index === queue.length - 1;
      down.append(icon('chevron-down'));
      down.addEventListener('click', (event) => {
        event.stopPropagation();
        if (index < queue.length - 1) move(index + 1);
      });

      tools.append(up, down);
      row.append(tools);

      const remove = document.createElement('button');
      remove.type = 'button';
      remove.className = 'queue-remove';
      remove.title = 'Убрать из очереди';
      remove.setAttribute('aria-label', `Убрать ${item.title} из очереди`);
      remove.append(icon('trash'));
      remove.addEventListener('click', (event) => {
        event.stopPropagation();
        socket.send('room:queue:remove', { itemId: item.uid }).catch((error) => showToast(error.message, true));
      });
      row.append(remove);
    }
    dom.queueList.append(row);
  }
  updateControls();
}

export async function handleChat(event) {
  event.preventDefault();
  const text = dom.chatInput.value.trim();
  if (!text) return;
  const previous = dom.chatInput.value;
  dom.chatInput.value = '';
  dom.sendBtn.disabled = true;
  try {
    await socket.send('room:chat', { text });
  } catch (error) {
    dom.chatInput.value = previous;
    showToast(error.message, true);
    if (error.code === 'rate_limited') dom.chatInput.value = previous;
  } finally {
    dom.sendBtn.disabled = !state.online;
  }
}

export async function handleQueueAdd(event) {
  event.preventDefault();
  const raw = dom.queueInput.value.trim();
  if (!raw) return;
  const parsed = parseVideoUrl(raw);
  if (!parsed) {
    showToast('Не понял ссылку. Нужен YouTube, Vimeo, Rutube, VK, OK, Archive или прямой файл.', true);
    return;
  }
  dom.queueInput.value = '';
  try {
    await socket.send('room:queue:add', { url: raw });
    saveRecent(parsed);
    showToast('Видео добавлено в очередь.');
    showTab('queue');
  } catch (error) {
    dom.queueInput.value = raw;
    showToast(error.message, true);
  }
}

export function showTab(panel) {
  const chatActive = panel === 'chat';
  dom.chatTab.classList.toggle('is-active', chatActive);
  dom.queueTab.classList.toggle('is-active', !chatActive);
  dom.chatTab.setAttribute('aria-selected', String(chatActive));
  dom.queueTab.setAttribute('aria-selected', String(!chatActive));
  dom.chatPanel.hidden = !chatActive;
  dom.queuePanel.hidden = chatActive;
}
