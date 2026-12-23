import { expect, test } from 'bun:test';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { MediaCache } from '../src/media.js';

test('a video nobody needs is deleted after the grace period', () => {
  const dir = mkdtempSync(join(tmpdir(), 'kinoroom-media-'));
  const cache = new MediaCache(dir, { command: 'false' });
  const url = 'https://example.test/video';
  const key = 'a'.repeat(16);
  mkdirSync(join(dir, key));
  writeFileSync(join(dir, key, 'seg0.m4s'), 'x');
  cache.jobs.set(url, { url, key, status: 'ready' });
  cache.sweep(new Set([url]), 0);
  cache.sweep(new Set(), 1000);
  expect(existsSync(cache.path(key))).toBe(true);
  cache.sweep(new Set(), 40_000);
  expect(existsSync(cache.path(key))).toBe(false);
  rmSync(dir, { recursive: true });
});
