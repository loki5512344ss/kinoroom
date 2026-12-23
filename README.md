<p align="center">
<pre class="not-prose" style="text-align:center;font-family:monospace;">
  █████   ████  ███                     
 ▒▒███   ███▒  ▒▒▒                      
  ▒███  ███    ████  ████████    ██████ 
  ▒███████    ▒▒███ ▒▒███▒▒███  ███▒▒███
  ▒███▒▒███    ▒███  ▒███ ▒███ ▒███ ▒███
  ▒███ ▒▒███   ▒███  ▒███ ▒███ ▒███ ▒███
  █████ ▒▒████ █████ ████ █████▒▒██████ 
 ▒▒▒▒▒   ▒▒▒▒ ▒▒▒▒▒ ▒▒▒▒ ▒▒▒▒▒  ▒▒▒▒▒▒  
  ███████████                                    
 ▒▒███▒▒▒▒▒███                                   
  ▒███    ▒███   ██████   ██████  █████████████  
  ▒██████████   ███▒▒███ ███▒▒███▒▒███▒▒███▒▒███ 
  ▒███▒▒▒▒▒███ ▒███ ▒███▒███ ▒███ ▒███ ▒███ ▒███ 
  ▒███    ▒███ ▒███ ▒███▒███ ▒███ ▒███ ▒███ ▒███ 
  █████   █████▒▒██████ ▒▒██████  █████▒███ █████
 ▒▒▒▒▒   ▒▒▒▒▒  ▒▒▒▒▒▒   ▒▒▒▒▒▒  ▒▒▒▒▒ ▒▒▒ ▒▒▒▒▒ 
</pre>
</p>

<p align="center"><em>Watch videos together with friends. One link, everything in sync.</em></p>

<p align="center">
  <img src="https://img.shields.io/badge/runtime-Bun-f9f1e1" alt="Bun">
  <img src="https://img.shields.io/badge/npm%20dependencies-0-brightgreen" alt="0 npm dependencies">
  <img src="https://img.shields.io/badge/status-in%20development-8a6d3b" alt="In development">
  <img src="https://img.shields.io/badge/license-GPL--3.0-red" alt="GPL-3.0">
</p>

<p align="center">
  <b>English</b> · <a href="#ru">Русский</a>
</p>

----

KinoRoom is a small self-hosted watch party. Paste a link, send the invite, and play,
pause and seek follow the host. No sign-up: you get a `user12345678` nickname and a color.

## Key Features

- **Two players**, chosen when the room is created. *Ad-free*: the server fetches the video
  with `yt-dlp` and streams it in 4-second pieces. *YouTube*: the official embedded player.
- **Many sources**: YouTube, direct MP4 / WebM / OGG links. Vimeo, Rutube, VK, OK,
  Dailymotion and Internet Archive go through `yt-dlp` and are not tested yet.
- **In sync**: video, play / pause, position, speed, queue, chat, people list.
- **Host rights** can be handed to anyone in the room. Friends can add videos until the host
  turns that off.
- **Active rooms** on the home page.
- **Nothing piles up**: a video is deleted half a minute after nobody needs it.
- **SponsorBlock** skips sponsor segments.

## Quick start

Needs [Bun](https://bun.sh), `yt-dlp`, `ffmpeg` and Node.js. Linux only.

```bash
bun start                              # http://localhost:3000
bun run host watch.example.com         # your domain, HTTPS included
```

Settings can live in `.env`: copy `.env.example`.

`host` runs the server behind [Caddy](https://caddyserver.com) (installed, or taken from Nix).
Point the domain's DNS record at the machine and open ports 80 and 443. If Caddy may not
bind them: `sudo sysctl net.ipv4.ip_unprivileged_port_start=80`. Invite links use the domain.

| Variable | Default | Meaning |
|---|---|---|
| `PORT`, `HOST` | `3000`, `0.0.0.0` | Where the server listens |
| `SITE_PASSWORD` | empty | Password for the whole site |
| `PUBLIC_URL` | empty | Address used in invite links |
| `TRUST_PROXY` | off | `1` to read the visitor IP from your proxy |
| `MEDIA_MAX_GB` | `10` | Video cache limit |
| `MEDIA_MAX_MINUTES` | `240` | Longest video |
| `PROFILE_DB` | `data/kinoroom.sqlite` | Profiles |
| `PROFILE_SALT` | generated | Salt for the IP hash |

## Performance

Measured with `bun run bench <video-url>` on a Xeon E5-2680 v3 (24 threads).

| What | Result |
|---|---|
| Server start | 65 ms |
| Memory, idle | 41 MB |
| Memory, room of 25 | 53 MB |
| Chat message to 25 viewers | 1.2 ms |
| Page, without fonts | 37 KB gzip |
| Fonts | 38 KB |
| `hls.js`, only when a video plays | 119 KB gzip |
| `/styles.css` with gzip | 3 800 requests/s |
| 10-minute 1080p video, first pieces | 8 to 11 s |
| 10-minute 1080p video, complete | 39 s, 17 s of CPU |
| Peak memory while fetching it | 433 MB |
| Disk for it | 298 MB |

Fetching video is by far the heaviest part. Two videos are fetched at a time.

## Project Structure

| Path | Description |
|---|---|
| `src/` | Server: `http/`, `ws/`, `rooms/`, video in `media.js` |
| `public/js/` | Browser client: `core/`, `home/`, `room/`, `player/` |
| `shared/` | Link parsing and nicknames, used by both |
| `scripts/` | `host.sh`, `bench.js` |
| `test/` | `bun test` |

Limits: 450 lines per JS file, 500 per CSS file, 6 files per folder.

## Before you open it to the world

- Fetching videos from YouTube is against its Terms of Service. It can stop working after
  changes on their side (update `yt-dlp` first), and your server's IP can be limited.
- Without `SITE_PASSWORD` anyone who opens the site sees the rooms, can join them and can
  make your server download videos.
- In the ad-free player you can only seek inside the part already fetched.
- Rooms live in memory and disappear on restart.

## License

GPL-3.0-or-later. See [LICENSE](LICENSE).
Bundled: [hls.js](https://github.com/video-dev/hls.js) (Apache-2.0),
[Manrope](https://github.com/googlefonts/manrope) (OFL-1.1).

----

<a name="ru"></a>

## Русская версия

KinoRoom: маленький сайт для совместного просмотра на своём сервере. Вставил ссылку,
отправил приглашение, и пауза с перемоткой повторяются у всех. Регистрации нет: выдаётся
ник `user12345678` и цвет.

## Ключевые особенности

- **Два плеера** на выбор при создании комнаты. *Без рекламы*: сервер забирает видео через
  `yt-dlp` и отдаёт кусками по 4 секунды. *YouTube*: официальный встроенный плеер.
- **Источники**: YouTube и прямые ссылки MP4 / WebM / OGG. Vimeo, Rutube, VK, OK,
  Dailymotion и Internet Archive идут через `yt-dlp` и пока не проверены.
- **Синхронизация**: видео, пауза, место, скорость, очередь, чат, список людей.
- **Права ведущего** можно передать. Друзья добавляют видео, пока ведущий это не запретит.
- **Активные комнаты** на главной.
- **Ничего не копится**: видео удаляется через полминуты после того, как стало не нужно.
- **SponsorBlock** пропускает спонсорские вставки.

## Запуск

Нужны [Bun](https://bun.sh), `yt-dlp`, `ffmpeg` и Node.js. Только Linux.

```bash
bun start                              # http://localhost:3000
bun run host watch.example.com         # свой домен, HTTPS уже внутри
```

Настройки можно держать в `.env`: скопируйте `.env.example`. Пароль на сайт: `SITE_PASSWORD`.

`host` поднимает сервер за [Caddy](https://caddyserver.com) (установленным или из Nix).
Направьте DNS домена на машину и откройте порты 80 и 443. Если Caddy не может их занять:
`sudo sysctl net.ipv4.ip_unprivileged_port_start=80`. Ссылки-приглашения будут с доменом.
Переменные окружения описаны в таблице выше.

## Производительность

Замерено командой `bun run bench <ссылка>` на Xeon E5-2680 v3 (24 потока). Сервер в простое
занимает 41 МБ, с комнатой на 25 человек 53 МБ. Страница без шрифтов весит 37 КБ в gzip.
Ролик на 10 минут в 1080p стартует через 8–11 секунд, забирается целиком за 39 секунд,
в пике нужно 433 МБ памяти. Самое тяжёлое здесь: загрузка видео.

## Перед тем как открывать всем

- Скачивание с YouTube нарушает его правила. Оно может сломаться (сначала обновите
  `yt-dlp`), а IP сервера могут ограничить.
- Без `SITE_PASSWORD` любой, кто открыл сайт, видит комнаты, может зайти и заставить сервер
  качать видео.
- В плеере без рекламы перематывать можно только по загруженной части.
- Комнаты живут в памяти и пропадают после перезапуска.

## Лицензия

GPL-3.0-or-later. См. [LICENSE](LICENSE).
