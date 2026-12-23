import { emit, wait } from './shared.js';

export const YOUTUBE_API = 'https://www.youtube.com/iframe_api';

let youtubePromise = null;

export function loadYouTubeApi() {
  if (window.YT?.Player) return Promise.resolve(window.YT);
  if (youtubePromise) return youtubePromise;
  youtubePromise = new Promise((resolve, reject) => {
    const previous = window.onYouTubeIframeAPIReady;
    window.onYouTubeIframeAPIReady = () => {
      if (typeof previous === 'function') previous();
      if (window.YT?.Player) resolve(window.YT);
      else reject(new Error('YouTube API не загрузился'));
    };
    const script = document.createElement('script');
    script.src = YOUTUBE_API;
    script.async = true;
    script.onerror = () => reject(new Error('Не удалось загрузить YouTube API'));
    document.head.append(script);
  });
  return youtubePromise;
}

export async function createYouTube({ mount, item, onEvent }) {
  const YT = await loadYouTubeApi();
  const host = document.createElement('div');
  host.className = 'youtube-player-host';
  mount.replaceChildren(host);

  let player = null;
  let ready = false;
  let destroyed = false;
  let playing = false;
  let muted = false;
  let volume = 1;
  let rate = 1;
  let captions = false;

  // YouTube turns captions on by account settings; unloading the module hides them.
  const applyCaptions = () => {
    if (!ready || destroyed) return;
    for (const name of ['captions', 'cc']) {
      if (captions) player.loadModule?.(name);
      else player.unloadModule?.(name);
    }
  };

  const adapter = {
    type: 'youtube',
    synced: true,
    play() {
      if (!ready || destroyed) return;
      player.playVideo();
    },
    pause() {
      if (!ready || destroyed) return;
      player.pauseVideo();
    },
    seek(seconds) {
      if (!ready || destroyed) return;
      player.seekTo(Math.max(0, Number(seconds) || 0), true);
    },
    getTime() {
      if (!ready || destroyed) return 0;
      return Number(player.getCurrentTime?.()) || 0;
    },
    getDuration() {
      if (!ready || destroyed) return 0;
      return Number(player.getDuration?.()) || 0;
    },
    setVolume(value) {
      volume = Math.max(0, Math.min(1, Number(value) || 0));
      muted = volume === 0;
      if (ready) {
        player.setVolume(Math.round(volume * 100));
        if (muted) player.mute();
        else player.unMute();
      }
    },
    getVolume() {
      return volume;
    },
    setMuted(value) {
      muted = Boolean(value);
      if (!ready) return;
      if (muted) player.mute();
      else player.unMute();
    },
    isMuted() {
      return muted;
    },
    setRate(value) {
      rate = Math.max(0.25, Math.min(2, Number(value) || 1));
      if (ready) player.setPlaybackRate(rate);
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
    setCaptions(value) {
      captions = Boolean(value);
      applyCaptions();
    },
    supportsPip: false,
    destroy() {
      destroyed = true;
      try {
        player?.destroy?.();
      } catch {
        // Player can already be gone.
      }
    },
  };

  await Promise.race([
    new Promise((resolve, reject) => {
      player = new YT.Player(host, {
        videoId: item.id,
        playerVars: {
          autoplay: 0,
          enablejsapi: 1,
          controls: 0,
          disablekb: 1,
          fs: 0,
          rel: 0,
          playsinline: 1,
          modestbranding: 1,
          origin: location.origin,
        },
        events: {
          onReady(event) {
            if (destroyed) {
              event.target.destroy();
              reject(new Error('Плеер закрыт'));
              return;
            }
            ready = true;
            player = event.target;
            player.setVolume(Math.round(volume * 100));
            if (muted) player.mute();
            player.setPlaybackRate(rate);
            emit(onEvent, { type: 'ready' });
            resolve();
          },
          // The captions module appears some time after playback starts.
          onApiChange() {
            if (!captions) applyCaptions();
          },
          onStateChange(event) {
            if (destroyed) return;
            if (event.data === 1) {
              playing = true;
              if (!captions) applyCaptions();
              emit(onEvent, { type: 'state', playing: true });
            } else if (event.data === 2) {
              playing = false;
              emit(onEvent, { type: 'state', playing: false });
            } else if (event.data === 0) {
              playing = false;
              emit(onEvent, { type: 'ended' });
            }
          },
          onError(event) {
            const code = Number(event.data);
            const messages = {
              2: 'YouTube не понял ссылку на видео.',
              5: 'YouTube не смог запустить этот формат в браузере.',
              100: 'Видео удалено или закрыто автором.',
              101: 'Автор запретил встраивать это видео. Открой его на YouTube или выбери другое.',
              150: 'Автор запретил встраивать это видео. Открой его на YouTube или выбери другое.',
            };
            const message = messages[code] || `YouTube не смог открыть видео (код ${code || 'unknown'}).`;
            emit(onEvent, { type: 'error', message });
            reject(new Error(message));
          },
        },
      });
    }),
    wait(15_000, 'YouTube не ответил за 15 секунд'),
  ]);

  return adapter;
}
