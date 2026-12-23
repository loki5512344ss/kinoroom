export const AVATAR_SHAPES = ['fox', 'cat', 'owl', 'bear', 'rabbit', 'frog', 'panda', 'bot', 'ghost', 'penguin'];

export const AVATAR_SHAPE_LABELS = {
  fox: 'Лис',
  cat: 'Кот',
  owl: 'Сова',
  bear: 'Медведь',
  rabbit: 'Кролик',
  frog: 'Жабка',
  panda: 'Панда',
  bot: 'Робот',
  ghost: 'Призрак',
  penguin: 'Пингвин',
};

export const AVATAR_COLORS = {
  amber: { label: 'Янтарь', bg: '#f6b84a', ink: '#3a2407', accent: '#ffe1a1' },
  teal: { label: 'Бирюза', bg: '#62d5c4', ink: '#073b36', accent: '#c6fff5' },
  rose: { label: 'Роза', bg: '#ff9aa5', ink: '#4a0c14', accent: '#ffdbe0' },
  blue: { label: 'Небо', bg: '#8dbdff', ink: '#0b2b55', accent: '#dceaff' },
  lime: { label: 'Лайм', bg: '#b8dd73', ink: '#24380a', accent: '#efffc9' },
  violet: { label: 'Сирень', bg: '#bca6ff', ink: '#2b174f', accent: '#ebe1ff' },
  orange: { label: 'Апельсин', bg: '#ffb26e', ink: '#4a2105', accent: '#ffe3c6' },
  mint: { label: 'Мята', bg: '#8ee0b0', ink: '#0a3a20', accent: '#d9ffe9' },
};

export const AVATAR_COLOR_IDS = Object.keys(AVATAR_COLORS);
export const DEFAULT_AVATAR = 'fox-amber';

function pick(list) {
  return list[Math.floor(Math.random() * list.length)];
}

export function randomNickname() {
  return `user${String(Math.floor(Math.random() * 1e8)).padStart(8, '0')}`;
}

export function normalizeNickname(value) {
  return String(value ?? '')
    .replace(/[\u0000-\u001f\u007f]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 24);
}

export function isValidNickname(value) {
  const nickname = normalizeNickname(value);
  return nickname.length >= 2 && nickname.length <= 24;
}

export function parseAvatar(value) {
  const avatar = String(value || '');
  const separator = avatar.lastIndexOf('-');
  if (separator < 1) return { shape: 'fox', color: 'amber' };
  const shape = avatar.slice(0, separator);
  const color = avatar.slice(separator + 1);
  if (!AVATAR_SHAPES.includes(shape) || !AVATAR_COLORS[color]) return { shape: 'fox', color: 'amber' };
  return { shape, color };
}

export function isValidAvatar(value) {
  const avatar = String(value || '');
  const separator = avatar.lastIndexOf('-');
  if (separator < 1) return false;
  return AVATAR_SHAPES.includes(avatar.slice(0, separator)) && Boolean(AVATAR_COLORS[avatar.slice(separator + 1)]);
}

export function randomAvatar() {
  return `${pick(AVATAR_SHAPES)}-${pick(AVATAR_COLOR_IDS)}`;
}

export function avatarColor(value) {
  return parseAvatar(value).color;
}

export function avatarLabel(value) {
  const { shape, color } = parseAvatar(value);
  return `${AVATAR_SHAPE_LABELS[shape]} · ${AVATAR_COLORS[color].label}`;
}

export function avatarSvg(value) {
  const { color } = parseAvatar(value);
  return `<svg viewBox="0 0 64 64" aria-hidden="true"><circle cx="32" cy="32" r="32" fill="${AVATAR_COLORS[color].bg}"/></svg>`;
}
