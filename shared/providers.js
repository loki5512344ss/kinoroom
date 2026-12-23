const YOUTUBE_ID = /^[A-Za-z0-9_-]{11}$/;
const VIMEO_ID = /^\d{5,12}$/;
const DIRECT_FILE = /\.(mp4|m4v|webm|ogv|ogg|mov|m3u8)$/i;

export const PROVIDER_INFO = {
  youtube: { label: 'YouTube', short: 'YT', tone: 'red', synced: true },
  vimeo: { label: 'Vimeo', short: 'V', tone: 'blue', synced: true },
  dailymotion: { label: 'Dailymotion', short: 'DM', tone: 'indigo', synced: true },
  rutube: { label: 'Rutube', short: 'RT', tone: 'violet', synced: true },
  vk: { label: 'VK Видео', short: 'VK', tone: 'blue', synced: true },
  ok: { label: 'OK Видео', short: 'OK', tone: 'orange', synced: true },
  archive: { label: 'Internet Archive', short: 'IA', tone: 'green', synced: true },
  direct: { label: 'Прямое видео', short: 'MP4', tone: 'teal', synced: true },
};

function makeItem(provider, id, url, extra = {}) {
  const info = PROVIDER_INFO[provider];
  return {
    provider,
    providerLabel: info.label,
    providerShort: info.short,
    providerTone: info.tone,
    synced: info.synced,
    id,
    url,
    ...extra,
  };
}

function normalizedUrl(raw) {
  const value = String(raw || '').trim();
  if (!value || value.length > 2000) return null;
  const withScheme = /^[a-z][a-z\d+.-]*:/i.test(value) ? value : `https://${value}`;
  try {
    const url = new URL(withScheme);
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
    return url;
  } catch {
    return null;
  }
}

function pathParts(url) {
  return url.pathname.split('/').filter(Boolean);
}

function parseYouTube(url) {
  const host = url.hostname.replace(/^www\./, '').replace(/^m\./, '');
  if (!['youtube.com', 'youtube-nocookie.com', 'music.youtube.com', 'youtu.be'].includes(host)) {
    return null;
  }

  let id = '';
  const parts = pathParts(url);
  if (host === 'youtu.be') {
    id = parts[0] || '';
  } else if (url.pathname === '/watch') {
    id = url.searchParams.get('v') || '';
  } else if (['shorts', 'embed', 'live', 'v'].includes(parts[0])) {
    id = parts[1] || '';
  }

  if (!YOUTUBE_ID.test(id)) return null;
  return makeItem('youtube', id, `https://www.youtube.com/watch?v=${id}`, {
    embedUrl: `https://www.youtube.com/embed/${id}`,
    thumbnail: `https://i.ytimg.com/vi/${id}/hqdefault.jpg`,
  });
}

function parseVimeo(url) {
  const host = url.hostname.replace(/^www\./, '');
  if (!['vimeo.com', 'player.vimeo.com'].includes(host)) return null;

  const parts = pathParts(url);
  if (parts[0] === 'video') parts.shift();
  const id = parts.find((part) => VIMEO_ID.test(part));
  if (!id) return null;

  const idIndex = parts.indexOf(id);
  const possibleHash = parts[idIndex + 1];
  const pathHash = possibleHash && /^[a-zA-Z0-9]{6,}$/.test(possibleHash) ? possibleHash : '';
  const queryHash = url.searchParams.get('h') || '';
  const hash = pathHash || (/^[a-zA-Z0-9]{6,}$/.test(queryHash) ? queryHash : '');
  return makeItem('vimeo', id, `https://vimeo.com/${id}${hash ? `/${hash}` : ''}`, {
    hash,
    embedUrl: `https://player.vimeo.com/video/${id}${hash ? `?h=${encodeURIComponent(hash)}` : ''}`,
  });
}

function parseDailymotion(url) {
  const host = url.hostname.replace(/^www\./, '');
  if (!['dailymotion.com', 'dai.ly', 'geo.dailymotion.com'].includes(host)) return null;
  const parts = pathParts(url);
  const videoIndex = parts.indexOf('video');
  const id = videoIndex >= 0 ? parts[videoIndex + 1] : parts[0];
  if (!id || !/^[a-zA-Z0-9]{5,}$/.test(id)) return null;
  return makeItem('dailymotion', id, `https://www.dailymotion.com/video/${id}`, {
    embedUrl: `https://www.dailymotion.com/embed/video/${id}`,
  });
}

function parseRutube(url) {
  const host = url.hostname.replace(/^www\./, '');
  if (!['rutube.ru', 'm.rutube.ru'].includes(host)) return null;
  const parts = pathParts(url);
  const index = parts.findIndex((part) => part === 'video' || part === 'embed');
  const id = parts[index + 1];
  if (!id || !/^[a-zA-Z0-9_-]{8,}$/.test(id)) return null;
  return makeItem('rutube', id, `https://rutube.ru/video/${id}/`, {
    embedUrl: `https://rutube.ru/play/embed/${id}`,
  });
}

function parseVk(url) {
  const host = url.hostname.replace(/^www\./, '');
  if (!['vk.com', 'm.vk.com', 'vkvideo.ru', 'm.vkvideo.ru'].includes(host)) return null;

  let oid = '';
  let id = '';
  const match = url.pathname.match(/\/video(-?\d+)_(\d+)/);
  if (match) {
    oid = match[1];
    id = match[2];
  } else if (url.pathname.includes('video_ext.php')) {
    oid = url.searchParams.get('oid') || '';
    id = url.searchParams.get('id') || '';
  }
  if (!/^-?\d+$/.test(oid) || !/^\d+$/.test(id)) return null;
  const hash = url.searchParams.get('hash') || '';
  return makeItem('vk', `${oid}_${id}`, `https://vk.com/video${oid}_${id}`, {
    embedUrl: `https://vk.com/video_ext.php?oid=${encodeURIComponent(oid)}&id=${encodeURIComponent(id)}${hash ? `&hash=${encodeURIComponent(hash)}` : ''}`,
  });
}

function parseOk(url) {
  const host = url.hostname.replace(/^www\./, '');
  if (!['ok.ru', 'm.ok.ru', 'odnoklassniki.ru'].includes(host)) return null;
  const match = url.pathname.match(/\/video\/(\d+)/);
  if (!match) return null;
  return makeItem('ok', match[1], `https://ok.ru/video/${match[1]}`, {
    embedUrl: `https://ok.ru/videoembed/${match[1]}`,
  });
}

function parseArchive(url) {
  const host = url.hostname.replace(/^www\./, '');
  if (host !== 'archive.org') return null;
  const match = url.pathname.match(/\/(?:details|embed)\/([^/]+)/);
  if (!match) return null;
  return makeItem('archive', match[1], `https://archive.org/details/${match[1]}`, {
    embedUrl: `https://archive.org/embed/${match[1]}`,
  });
}

// Block LAN/link-local targets: another participant must not be able to make
// every viewer's browser probe their own network. Loopback stays allowed so the
// bundled demo file can be used locally.
const PRIVATE_HOST =
  /^(?:0\.|10\.|169\.254\.|192\.168\.|172\.(?:1[6-9]|2\d|3[01])\.)|^(?:fc|fd|fe80)[0-9a-f]{0,2}:|\.local$/i;

function parseDirect(url) {
  if (!DIRECT_FILE.test(url.pathname)) return null;
  if (PRIVATE_HOST.test(url.hostname)) return null;
  const clean = new URL(url.href);
  clean.hash = '';
  return makeItem('direct', clean.href, clean.href, {
    directType: /\.m3u8$/i.test(clean.pathname) ? 'hls' : 'file',
  });
}

export function parseVideoUrl(raw) {
  const url = normalizedUrl(raw);
  if (!url) return null;
  return (
    parseYouTube(url) ||
    parseVimeo(url) ||
    parseDailymotion(url) ||
    parseRutube(url) ||
    parseVk(url) ||
    parseOk(url) ||
    parseArchive(url) ||
    parseDirect(url)
  );
}

export function oembedUrl(item) {
  if (!item) return null;
  const target = encodeURIComponent(item.url);
  if (item.provider === 'youtube') {
    return `https://www.youtube.com/oembed?url=${target}&format=json`;
  }
  if (item.provider === 'vimeo') {
    return `https://vimeo.com/api/oembed.json?url=${target}`;
  }
  if (item.provider === 'dailymotion') {
    return `https://www.dailymotion.com/services/oembed?url=${target}`;
  }
  return null;
}

export function providerSupportsSync(provider) {
  return Boolean(PROVIDER_INFO[provider]?.synced);
}
