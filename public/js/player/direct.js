import { emit, wait } from './shared.js';

let hlsPromise = null;

export function loadHls() {
  hlsPromise ||= new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.src = '/vendor/hls.light.min.js';
    script.onload = () => resolve(window.Hls);
    script.onerror = () => {
      hlsPromise = null;
      reject(new Error('Не загрузился модуль плеера.'));
    };
    document.head.append(script);
  });
  return hlsPromise;
}

export async function createDirect({ mount, item, onEvent }) {
  if (item.directType === 'hls' && !document.createElement('video').canPlayType('application/vnd.apple.mpegurl')) {
    throw new Error('Этот браузер не умеет HLS без библиотеки. Для Chrome/Firefox используй MP4 или WebM.');
  }

  const video = document.createElement('video');
  video.className = 'direct-video';
  const Hls = item.directType === 'stream' ? await loadHls() : null;
  let hls = null;
  if (Hls?.isSupported()) {
    // startPosition: a still-growing playlist must not jump to its newest part.
    hls = new Hls({ enableWorker: false, startPosition: 0, maxBufferLength: 60, backBufferLength: 60 });
    hls.on(Hls.Events.ERROR, (_, data) => {
      if (data.fatal) emit(onEvent, { type: 'error', message: 'Видео оборвалось. Добавь ссылку заново.' });
    });
    hls.loadSource(item.url);
    hls.attachMedia(video);
  } else {
    video.src = item.url;
  }
  video.playsInline = true;
  video.preload = 'auto';
  video.controls = false;
  mount.replaceChildren(video);

  let ready = false;
  let destroyed = false;
  let playing = false;
  let muted = false;
  let rate = 1;
  let volume = 1;

  video.addEventListener('play', () => {
    playing = true;
    emit(onEvent, { type: 'state', playing: true });
  });
  video.addEventListener('pause', () => {
    playing = false;
    emit(onEvent, { type: 'state', playing: false });
  });
  video.addEventListener('ended', () => {
    playing = false;
    emit(onEvent, { type: 'ended' });
  });
  video.addEventListener('error', () => {
    emit(onEvent, { type: 'error', message: 'Не удалось открыть видеофайл. Проверь ссылку и CORS.' });
  });

  await Promise.race([
    new Promise((resolve, reject) => {
      const done = () => {
        cleanup();
        ready = true;
        try {
          if (video.currentTime === 0) video.currentTime = 0.001;
        } catch {
          // Some servers do not support seeking before the first frame.
        }
        video.volume = volume;
        video.playbackRate = rate;
        emit(onEvent, { type: 'ready' });
        resolve();
      };
      const fail = () => {
        cleanup();
        reject(new Error('Видеофайл не загрузился.'));
      };
      const cleanup = () => {
        video.removeEventListener('loadedmetadata', done);
        video.removeEventListener('error', fail);
      };
      video.addEventListener('loadedmetadata', done, { once: true });
      video.addEventListener('error', fail, { once: true });
    }),
    wait(15_000, 'Видеофайл не ответил за 15 секунд'),
  ]);

  return {
    type: 'direct',
    synced: true,
    play() {
      if (!destroyed) return video.play();
      return Promise.resolve();
    },
    pause() {
      if (!destroyed) video.pause();
    },
    seek(seconds) {
      if (!destroyed) video.currentTime = Math.max(0, Number(seconds) || 0);
    },
    getTime() {
      return Number(video.currentTime) || 0;
    },
    getDuration() {
      // The full length is known before the last segment arrives.
      return Number(item.duration) || Number(video.duration) || 0;
    },
    setVolume(value) {
      volume = Math.max(0, Math.min(1, Number(value) || 0));
      muted = volume === 0;
      video.volume = volume;
      video.muted = muted;
    },
    getVolume() {
      return volume;
    },
    setMuted(value) {
      muted = Boolean(value);
      video.muted = muted;
    },
    isMuted() {
      return muted;
    },
    setRate(value) {
      rate = Math.max(0.25, Math.min(2, Number(value) || 1));
      video.playbackRate = rate;
    },
    getRate() {
      return rate;
    },
    isPlaying() {
      return playing;
    },
    isAd() {
      return false;
    },
    supportsPip: Boolean(document.pictureInPictureEnabled && video.requestPictureInPicture),
    async pip() {
      try {
        if (document.pictureInPictureElement) await document.exitPictureInPicture();
        else await video.requestPictureInPicture();
      } catch {
        // Browser may refuse PiP for this file.
      }
    },
    destroy() {
      destroyed = true;
      video.pause();
      hls?.destroy();
      video.removeAttribute('src');
      video.load();
      video.remove();
    },
  };
}
