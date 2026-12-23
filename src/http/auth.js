// Optional password for the whole site: set SITE_PASSWORD in .env.
import { createHmac, timingSafeEqual } from 'node:crypto';
import { withSecurity } from './assets.js';

const PASSWORD = process.env.SITE_PASSWORD || '';
const SECURE = (process.env.PUBLIC_URL || '').startsWith('https:') ? '; Secure' : '';
const COOKIE = 'kinoroom_session';
const MAX_TRIES = 10;
const LOCK_MS = 60_000;
// The login page needs these before the visitor is let in.
const OPEN_PATHS = /^\/(healthz|styles\.css|favicon\.svg|fonts\/[\w-]+\.woff2)$/;

const sign = (value) => createHmac('sha256', value).update('kinoroom-session').digest('hex');
const TOKEN = PASSWORD ? sign(PASSWORD) : '';
const tries = new Map();

function same(a, b) {
  return a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));
}

function signedIn(req) {
  const value = new RegExp(`(?:^|;\\s*)${COOKIE}=([a-f0-9]+)`).exec(req.headers.get('cookie') || '')?.[1];
  return Boolean(value) && same(value, TOKEN);
}

// The form has no action, so an invite's #room=… survives the sign-in.
function loginPage(status, note = '') {
  const html = `<!doctype html>
<html lang="ru">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Вход</title>
  <link rel="icon" href="/favicon.svg" type="image/svg+xml">
  <link rel="stylesheet" href="/styles.css">
</head>
<body>
  <main class="home">
    <form class="start-form" method="post">
      <h1><label for="password">Пароль</label></h1>
      <div class="url-row">
        <div class="url-field">
          <input id="password" name="password" type="password" autocomplete="current-password" required autofocus>
        </div>
        <button class="button button-primary" type="submit">Войти</button>
      </div>
      <p role="alert">${note}</p>
    </form>
  </main>
</body>
</html>`;
  return new Response(html, {
    status,
    headers: withSecurity({ 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' }),
  });
}

async function signIn(req, ip) {
  const now = Date.now();
  let entry = tries.get(ip);
  if (!entry || entry.until < now) {
    if (tries.size > 10_000) tries.clear();
    entry = { count: 0, until: now + LOCK_MS };
    tries.set(ip, entry);
  }
  if (++entry.count > MAX_TRIES) return loginPage(429, 'Слишком много попыток. Подождите минуту.');
  const password = new URLSearchParams(await req.text()).get('password') || '';
  if (!same(sign(password), TOKEN)) return loginPage(401, 'Неверный пароль.');
  tries.delete(ip);
  return new Response(null, {
    status: 303,
    headers: withSecurity({
      Location: '/',
      'Set-Cookie': `${COOKIE}=${TOKEN}; Path=/; Max-Age=2592000; HttpOnly; SameSite=Lax${SECURE}`,
    }),
  });
}

// Returns a response when the request must not reach the site, otherwise null.
export async function guard(req, url, ip) {
  if (!PASSWORD || OPEN_PATHS.test(url.pathname)) return null;
  if (req.method === 'POST' && url.pathname === '/') return signIn(req, ip);
  if (signedIn(req)) return null;
  if (url.pathname === '/' || url.pathname === '/index.html') return loginPage(401);
  return new Response('Unauthorized', { status: 401, headers: withSecurity() });
}
