import { Database } from 'bun:sqlite';
import { createHash, randomBytes } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { isValidAvatar, isValidNickname, normalizeNickname, randomAvatar, randomNickname } from '../shared/avatars.js';

const STAT_COLUMNS = {
  roomsCreated: 'rooms_created',
  roomsJoined: 'rooms_joined',
  messages: 'messages_sent',
  videos: 'videos_added',
  reactions: 'reactions_sent',
};

export function normalizeIp(raw) {
  let ip = String(raw || '').trim();
  if (!ip) return 'unknown';
  const zone = ip.indexOf('%');
  if (zone >= 0) ip = ip.slice(0, zone);
  if (ip.toLowerCase().startsWith('::ffff:')) ip = ip.slice(7);
  ip = ip.toLowerCase();
  if (!ip.includes(':')) return ip;
  const halves = ip.split('::');
  if (halves.length > 2) return ip;
  const head = halves[0] ? halves[0].split(':') : [];
  const tail = halves[1] ? halves[1].split(':') : [];
  if (halves.length === 1 && head.length !== 8) return ip;
  const missing = Math.max(0, 8 - head.length - tail.length);
  const parts = [...head, ...Array(missing).fill('0'), ...tail];
  if (parts.length !== 8 || parts.some((part) => !/^[0-9a-f]{1,4}$/.test(part))) return ip;
  return `ipv6:${parts.slice(0, 4).map((part) => part.padStart(4, '0')).join(':')}`;
}

export class ProfileError extends Error {
  constructor(code, message) {
    super(message);
    this.name = 'ProfileError';
    this.code = code;
  }
}

export class ProfileStore {
  constructor({
    path = ':memory:',
    now = Date.now,
    nicknameFactory = randomNickname,
    avatarFactory = randomAvatar,
    salt = '',
  } = {}) {
    if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true });
    this.now = now;
    this.nicknameFactory = nicknameFactory;
    this.avatarFactory = avatarFactory;
    this.db = new Database(path, { create: true });
    this.db.exec('PRAGMA journal_mode = WAL; PRAGMA busy_timeout = 5000;');
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS meta (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS profiles (
        ip_hash TEXT PRIMARY KEY,
        nickname TEXT NOT NULL,
        avatar TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL,
        last_seen INTEGER NOT NULL,
        rooms_created INTEGER NOT NULL DEFAULT 0,
        rooms_joined INTEGER NOT NULL DEFAULT 0,
        messages_sent INTEGER NOT NULL DEFAULT 0,
        videos_added INTEGER NOT NULL DEFAULT 0,
        reactions_sent INTEGER NOT NULL DEFAULT 0
      );
      CREATE INDEX IF NOT EXISTS profiles_last_seen ON profiles(last_seen);
    `);
    this.salt = salt || process.env.PROFILE_SALT || this.loadSalt();
  }

  loadSalt() {
    const existing = this.db.query('SELECT value FROM meta WHERE key = ?').get('profile_salt');
    if (existing?.value) return existing.value;
    const next = randomBytes(32).toString('hex');
    this.db.query('INSERT INTO meta (key, value) VALUES (?, ?)').run('profile_salt', next);
    return next;
  }

  hashIp(ip) {
    return createHash('sha256').update(`${this.salt}:${normalizeIp(ip)}`).digest('hex');
  }

  rowForHash(hash) {
    return this.db.query('SELECT * FROM profiles WHERE ip_hash = ?').get(hash) || null;
  }

  profileForHash(hash) {
    const row = this.rowForHash(hash);
    return row ? this.publicProfile(row) : null;
  }

  resolve(ip) {
    const hash = this.hashIp(ip);
    let row = this.rowForHash(hash);
    const timestamp = this.now();
    if (!row) {
      const nickname = this.nicknameFactory();
      const avatar = this.avatarFactory();
      this.db
        .query(
          'INSERT INTO profiles (ip_hash, nickname, avatar, created_at, updated_at, last_seen) VALUES (?, ?, ?, ?, ?, ?)',
        )
        .run(hash, nickname, avatar, timestamp, timestamp, timestamp);
      row = this.rowForHash(hash);
    } else if (timestamp - row.last_seen > 60_000) {
      this.db.query('UPDATE profiles SET last_seen = ? WHERE ip_hash = ?').run(timestamp, hash);
    }
    return { hash, profile: this.publicProfile(row) };
  }

  update(hash, { nickname, avatar }) {
    const clean = normalizeNickname(nickname);
    if (!isValidNickname(clean)) {
      throw new ProfileError('bad_nickname', 'Ник должен быть от 2 до 24 символов.');
    }
    if (!isValidAvatar(avatar)) {
      throw new ProfileError('bad_avatar', 'Такой аватарки нет.');
    }
    const timestamp = this.now();
    const result = this.db
      .query('UPDATE profiles SET nickname = ?, avatar = ?, updated_at = ?, last_seen = ? WHERE ip_hash = ?')
      .run(clean, avatar, timestamp, timestamp, hash);
    if (!result.changes) throw new ProfileError('profile_not_found', 'Профиль не найден.');
    return this.profileForHash(hash);
  }

  increment(hash, field, amount = 1) {
    const column = STAT_COLUMNS[field];
    if (!column) throw new ProfileError('bad_stat', 'Неизвестный счётчик.');
    this.db.query(`UPDATE profiles SET ${column} = ${column} + ? WHERE ip_hash = ?`).run(amount, hash);
    return this.profileForHash(hash);
  }

  publicProfile(row) {
    return {
      nickname: row.nickname,
      avatar: row.avatar,
      createdAt: row.created_at,
      stats: {
        roomsCreated: row.rooms_created,
        roomsJoined: row.rooms_joined,
        messages: row.messages_sent,
        videos: row.videos_added,
        reactions: row.reactions_sent,
      },
    };
  }

  prune(staleDays = 90) {
    const cutoff = this.now() - staleDays * 24 * 60 * 60 * 1000;
    return this.db.query('DELETE FROM profiles WHERE last_seen < ?').run(cutoff).changes;
  }

  close() {
    this.db.close();
  }
}
