
export const STORAGE = {
  volume: 'kinoroom.volume',
  muted: 'kinoroom.muted',
  sponsor: 'kinoroom.sponsor',
  recent: 'kinoroom.recent',
  player: 'kinoroom.player',
  captions: 'kinoroom.captions',
};

export function storageGet(key, fallback = '') {
  try {
    return localStorage.getItem(key) ?? fallback;
  } catch {
    return fallback;
  }
}

export function storageSet(key, value) {
  try {
    localStorage.setItem(key, value);
  } catch {
    // Private mode can reject storage; the app still works in memory.
  }
}

export const HOST_TOKEN_PREFIX = 'kinoroom.host.';

export function hostTokenFor(roomId) {
  try {
    return sessionStorage.getItem(`${HOST_TOKEN_PREFIX}${roomId}`) || '';
  } catch {
    return '';
  }
}

export function setHostToken(roomId, token) {
  try {
    if (token) sessionStorage.setItem(`${HOST_TOKEN_PREFIX}${roomId}`, token);
  } catch {
    // Session storage may be unavailable.
  }
}

export function clearHostToken(roomId) {
  try {
    if (roomId) sessionStorage.removeItem(`${HOST_TOKEN_PREFIX}${roomId}`);
  } catch {
    // Ignore.
  }
}

export function loadRecent() {
  try {
    const parsed = JSON.parse(storageGet(STORAGE.recent, '[]'));
    return Array.isArray(parsed) ? parsed.filter((item) => item && typeof item.url === 'string').slice(0, 6) : [];
  } catch {
    return [];
  }
}

export const state = {
  selfId: null,
  online: false,
  view: 'home',
  room: null,
  currentItem: null,
  player: null,
  playerReady: false,
  playerSeq: 0,
  playerError: null,
  pendingPlayback: null,
  playbackReceivedAt: 0,
  playing: false,
  seeking: false,
  profile: {
    nickname: 'Гость',
    avatar: 'fox-amber',
    stats: { roomsCreated: 0, roomsJoined: 0, messages: 0, videos: 0, reactions: 0 },
  },
  accountDraft: null,
  accountDirty: false,
  volume: Math.max(0, Math.min(1, Number(storageGet(STORAGE.volume, '0.9')) || 0.9)),
  muted: storageGet(STORAGE.muted, 'false') === 'true',
  sponsorEnabled: storageGet(STORAGE.sponsor, 'true') !== 'false',
  captions: storageGet(STORAGE.captions, 'false') === 'true',
  nativeCheckTimer: null,
  sponsorSegments: [],
  skippedSegments: new Set(),
  recent: loadRecent(),
  joining: false,
  reconnecting: false,
  pendingRoomCode: null,
  playCheckTimer: null,
  lastDriftCheck: 0,
  offlineNotified: false,
  toastTimer: null,
};
