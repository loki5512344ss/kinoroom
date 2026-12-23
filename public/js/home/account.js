import { AVATAR_COLORS, AVATAR_COLOR_IDS, avatarSvg, isValidAvatar, isValidNickname, normalizeNickname, parseAvatar } from '/shared/avatars.js';
import { dom } from '../core/dom.js';
import { state } from '../core/state.js';
import { socket } from '../core/socket.js';
import { showToast } from '../core/utils.js';
import { selfUser } from '../room/session.js';

export function initialOf(name) {
  return Array.from(String(name || 'Г').trim())[0]?.toUpperCase() || 'Г';
}

export function paintAvatar(element, name, avatar = '') {
  element.classList.remove(...AVATAR_COLOR_IDS.map((item) => `avatar-${item}`));
  if (isValidAvatar(avatar)) {
    const { color } = parseAvatar(avatar);
    element.classList.add(`avatar-${color}`);
    element.innerHTML = avatarSvg(avatar);
    element.dataset.avatar = avatar;
  } else {
    element.classList.add('avatar-neutral');
    element.textContent = initialOf(name);
    element.dataset.avatar = '';
  }
  element.title = name;
}

export function updateMyProfile() {
  const user = selfUser();
  const name = user?.name || state.profile.nickname || 'Гость';
  const avatar = user?.avatar || state.profile.avatar || '';
  if (user) {
    state.profile.nickname = user.name;
    state.profile.avatar = user.avatar || state.profile.avatar;
  }
  paintAvatar(dom.myAvatar, name, avatar);
  dom.myName.textContent = name;
  dom.myName.title = name;
  dom.profileChip?.setAttribute('aria-label', `Профиль: ${name}`);
}

export function applyProfile(profile, { force = false } = {}) {
  if (!profile?.nickname || !profile?.avatar) return;
  state.profile = {
    ...state.profile,
    ...profile,
    stats: { ...state.profile.stats, ...(profile.stats || {}) },
  };
  updateMyProfile();
  if (dom.accountDialog.open && (force || !state.accountDirty)) populateAccountForm();
}

export async function refreshProfile() {
  try {
    const response = await fetch('/api/me', { cache: 'no-store' });
    if (!response.ok) return;
    const data = await response.json();
    applyProfile(data.profile);
  } catch {
    // The WebSocket hello also carries the profile.
  }
}

export function selectedAvatarParts() {
  return parseAvatar(state.accountDraft?.avatar || state.profile.avatar);
}

export function renderAccountPicker() {
  const draft = state.accountDraft;
  if (!draft) return;
  const selected = parseAvatar(draft.avatar);
  paintAvatar(dom.accountAvatar, draft.nickname, draft.avatar);
  dom.colorGrid.replaceChildren();
  for (const color of AVATAR_COLOR_IDS) {
    const button = document.createElement('button');
    button.type = 'button';
    const swatch = AVATAR_COLORS[color];
    button.className = `color-option${selected.color === color ? ' is-selected' : ''}`;
    button.style.setProperty('--swatch', swatch.bg);
    button.setAttribute('aria-label', swatch.label);
    button.setAttribute('aria-pressed', String(selected.color === color));
    button.title = swatch.label;
    button.addEventListener('click', () => {
      draft.avatar = `${selectedAvatarParts().shape}-${color}`;
      state.accountDirty = true;
      renderAccountPicker();
    });
    dom.colorGrid.append(button);
  }
}

export function populateAccountForm() {
  state.accountDraft = {
    nickname: state.profile.nickname || 'Гость',
    avatar: state.profile.avatar || 'fox-amber',
  };
  state.accountDirty = false;
  dom.accountName.value = state.accountDraft.nickname;
  dom.accountError.hidden = true;
  renderAccountPicker();
}

export async function openAccountDialog() {
  populateAccountForm();
  if (!dom.accountDialog.open) dom.accountDialog.showModal();
  await refreshProfile();
  if (!state.accountDirty && dom.accountDialog.open) populateAccountForm();
}

export function setAccountError(message) {
  dom.accountError.textContent = message;
  dom.accountError.hidden = false;
}

export async function saveAccount(event) {
  event.preventDefault();
  const nickname = normalizeNickname(dom.accountName.value);
  const avatar = state.accountDraft?.avatar || '';
  if (!isValidNickname(nickname)) {
    setAccountError('Ник должен быть от 2 до 24 символов.');
    return;
  }
  if (!isValidAvatar(avatar)) {
    setAccountError('Выбери цвет.');
    return;
  }
  dom.accountError.hidden = true;
  dom.accountSave.disabled = true;
  dom.accountSave.textContent = 'Сохраняем…';
  try {
    await socket.connect();
    const response = await socket.send('profile:update', { nickname, avatar });
    state.accountDirty = false;
    applyProfile(response.profile, { force: true });
    dom.accountDialog.close();
    showToast('Профиль обновлён.');
  } catch (error) {
    setAccountError(error.message || 'Не удалось сохранить профиль.');
  } finally {
    dom.accountSave.disabled = false;
    dom.accountSave.textContent = 'Сохранить профиль';
  }
}

export function setupAccount() {
  dom.profileChip.addEventListener('click', () => void openAccountDialog());
  dom.accountForm.addEventListener('submit', saveAccount);
  dom.accountName.addEventListener('input', () => {
    if (!state.accountDraft) return;
    state.accountDraft.nickname = dom.accountName.value;
    state.accountDirty = true;
    dom.accountError.hidden = true;
    paintAvatar(dom.accountAvatar, state.accountDraft.nickname || 'Гость', state.accountDraft.avatar);
  });
  dom.accountDialog.addEventListener('close', () => {
    state.accountDirty = false;
  });
}
