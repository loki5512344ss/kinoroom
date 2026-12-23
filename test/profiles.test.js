import { beforeEach, describe, expect, test } from 'bun:test';
import { normalizeIp, ProfileError, ProfileStore } from '../src/profiles.js';

describe('IP profile store', () => {
  let clock;
  let store;
  let nicknameIndex;

  beforeEach(() => {
    clock = 1_000;
    nicknameIndex = 0;
    store = new ProfileStore({
      path: ':memory:',
      now: () => clock,
      nicknameFactory: () => `Ник ${++nicknameIndex}`,
      avatarFactory: () => 'fox-amber',
    });
  });

  test('same IP gets the same persistent profile', () => {
    const first = store.resolve('203.0.113.7');
    clock += 1000;
    const second = store.resolve('203.0.113.7');
    expect(second.profile.nickname).toBe(first.profile.nickname);
    expect(second.profile.avatar).toBe('fox-amber');
    expect(second.hash).toBe(first.hash);
    expect(first.hash).not.toContain('203.0.113.7');
    expect(first.profile.stats.roomsCreated).toBe(0);
  });

  test('different IPs get different profiles', () => {
    const a = store.resolve('203.0.113.7').profile;
    const b = store.resolve('203.0.113.8').profile;
    expect(a.nickname).not.toBe(b.nickname);
    expect(a.stats).not.toBe(b.stats);
  });

  test('nickname and avatar can be changed and validated', () => {
    const { hash } = store.resolve('203.0.113.7');
    const updated = store.update(hash, { nickname: '  Новый Ник  ', avatar: 'owl-teal' });
    expect(updated.nickname).toBe('Новый Ник');
    expect(updated.avatar).toBe('owl-teal');

    expect(() => store.update(hash, { nickname: '', avatar: 'owl-teal' })).toThrow(ProfileError);
    expect(() => store.update(hash, { nickname: 'ok', avatar: 'nope' })).toThrow(ProfileError);
    expect(store.profileForHash(hash).nickname).toBe('Новый Ник');
  });

  test('stats increment independently', () => {
    const { hash } = store.resolve('203.0.113.7');
    store.increment(hash, 'roomsCreated');
    store.increment(hash, 'roomsJoined', 2);
    store.increment(hash, 'messages', 3);
    store.increment(hash, 'videos');
    store.increment(hash, 'reactions');
    const profile = store.profileForHash(hash);
    expect(profile.stats).toEqual({
      roomsCreated: 1,
      roomsJoined: 2,
      messages: 3,
      videos: 1,
      reactions: 1,
    });
    expect(() => store.increment(hash, 'hacked')).toThrow(ProfileError);
  });

  test('last seen is updated lazily', () => {
    const { hash } = store.resolve('203.0.113.7');
    const initial = store.profileForHash(hash);
    clock += 120_000;
    store.resolve('203.0.113.7');
    const row = store.rowForHash(hash);
    expect(row.last_seen).toBe(clock);
    expect(initial.nickname).toBe(row.nickname);
  });

  test('salt is stable inside the same database', () => {
    const one = store.hashIp('203.0.113.7');
    const two = store.hashIp('203.0.113.7');
    expect(one).toBe(two);
    expect(one).toHaveLength(64);
  });
});

describe('IP normalization', () => {
  test('maps IPv4-mapped IPv6 to the same bucket', () => {
    expect(normalizeIp('::ffff:203.0.113.7')).toBe('203.0.113.7');
    expect(normalizeIp('203.0.113.7')).toBe('203.0.113.7');
  });

  test('uses the IPv6 /64 prefix and strips zones', () => {
    expect(normalizeIp('2001:db8:abcd:12::1')).toBe('ipv6:2001:0db8:abcd:0012');
    expect(normalizeIp('2001:db8:abcd:12:ffff::9')).toBe('ipv6:2001:0db8:abcd:0012');
    expect(normalizeIp('fe80::1%eth0')).toBe('ipv6:fe80:0000:0000:0000');
  });

  test('empty input is a stable fallback', () => {
    expect(normalizeIp('')).toBe('unknown');
  });
});
