// Server-wide singletons shared by the HTTP and WebSocket handlers.
import { join } from 'node:path';
import { MediaCache } from './media.js';
import { ProfileStore } from './profiles.js';
import { createRoomStore } from './rooms/store.js';

const ROOT = join(import.meta.dir, '..');

export const store = createRoomStore();
export const profileStore = new ProfileStore({
  path: process.env.PROFILE_DB || join(ROOT, 'data/kinoroom.sqlite'),
});
export const media = new MediaCache(process.env.MEDIA_DIR || join(ROOT, 'data/media'));
