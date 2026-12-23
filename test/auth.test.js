import { afterAll, beforeAll, expect, test } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const PORT = 33_000 + Math.floor(Math.random() * 900);
const BASE = `http://127.0.0.1:${PORT}`;
const scratch = mkdtempSync(join(tmpdir(), 'kinoroom-auth-'));
let server;

const login = (password) => fetch(BASE, { method: 'POST', body: new URLSearchParams({ password }), redirect: 'manual' });

beforeAll(async () => {
  server = Bun.spawn([process.execPath, 'src/server.js'], {
    cwd: join(import.meta.dir, '..'),
    env: { ...process.env, PORT: String(PORT), HOST: '127.0.0.1', PROFILE_DB: ':memory:', MEDIA_DIR: scratch, SITE_PASSWORD: 'открой' },
    stdout: 'ignore',
  });
  for (let i = 0; i < 200; i += 1) {
    if (await fetch(`${BASE}/healthz`).catch(() => null)) return;
    await Bun.sleep(20);
  }
});

afterAll(() => {
  server.kill();
  rmSync(scratch, { recursive: true, force: true });
});

test('nothing but the login page is open without the password', async () => {
  const page = await fetch(BASE);
  expect(page.status).toBe(401);
  expect(await page.text()).toContain('type="password"');
  for (const path of ['/api/rooms', '/api/me', '/js/setup.js', '/ws', '/media/demo.mp4']) {
    expect((await fetch(BASE + path)).status).toBe(401);
  }
  expect((await fetch(`${BASE}/styles.css`)).status).toBe(200);
});

test('the right password opens the site', async () => {
  expect((await login('мимо')).status).toBe(401);
  const response = await login('открой');
  expect(response.status).toBe(303);
  const cookie = response.headers.get('set-cookie').split(';')[0];
  expect((await fetch(`${BASE}/api/rooms`, { headers: { cookie } })).status).toBe(200);
});

test('guessing gets locked out', async () => {
  for (let i = 0; i < 10; i += 1) await login('мимо');
  expect((await login('открой')).status).toBe(429);
});
