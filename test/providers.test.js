import { describe, expect, test } from 'bun:test';
import { parseVideoUrl, providerSupportsSync } from '../shared/providers.js';

describe('parseVideoUrl', () => {
  test('YouTube: watch, short, shorts, live and nocookie links', () => {
    const expected = 'dQw4w9WgXcQ';
    for (const url of [
      'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
      'https://youtu.be/dQw4w9WgXcQ?t=42',
      'https://youtube.com/shorts/dQw4w9WgXcQ',
      'https://www.youtube.com/live/dQw4w9WgXcQ',
      'https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ',
      'youtube.com/watch?v=dQw4w9WgXcQ',
    ]) {
      const parsed = parseVideoUrl(url);
      expect(parsed?.provider).toBe('youtube');
      expect(parsed?.id).toBe(expected);
      expect(parsed?.synced).toBe(true);
      expect(parsed?.url).toBe('https://www.youtube.com/watch?v=dQw4w9WgXcQ');
    }
  });

  test('YouTube rejects malformed ids', () => {
    expect(parseVideoUrl('https://youtube.com/watch?v=short')).toBeNull();
    expect(parseVideoUrl('https://youtu.be/')).toBeNull();
  });

  test('Vimeo keeps unlisted hash', () => {
    const parsed = parseVideoUrl('https://vimeo.com/76979871/abc123def');
    expect(parsed?.provider).toBe('vimeo');
    expect(parsed?.id).toBe('76979871');
    expect(parsed?.hash).toBe('abc123def');
    expect(parsed?.embedUrl).toContain('h=abc123def');
    expect(parseVideoUrl('https://player.vimeo.com/video/76979871?h=abc123def')?.embedUrl).toContain('h=abc123def');
  });

  test('Dailymotion, Rutube, VK, OK and Archive are recognized', () => {
    expect(parseVideoUrl('https://www.dailymotion.com/video/x8abc12')?.provider).toBe('dailymotion');
    expect(parseVideoUrl('https://rutube.ru/video/0123456789abcdef0123456789abcdef/')?.provider).toBe('rutube');
    expect(parseVideoUrl('https://vk.com/video-123456_789012')?.provider).toBe('vk');
    expect(parseVideoUrl('https://vk.com/video_ext.php?oid=-123456&id=789012&hash=abc123')?.embedUrl).toContain('hash=abc123');
    expect(parseVideoUrl('https://ok.ru/video/1234567890')?.provider).toBe('ok');
    expect(parseVideoUrl('https://archive.org/details/BigBuckBunny_124')?.provider).toBe('archive');
  });

  test('direct MP4 and HLS keep query strings', () => {
    const mp4 = parseVideoUrl('https://cdn.example.com/film.mp4?token=abc');
    expect(mp4?.provider).toBe('direct');
    expect(mp4?.directType).toBe('file');
    expect(mp4?.url).toBe('https://cdn.example.com/film.mp4?token=abc');
    expect(parseVideoUrl('https://cdn.example.com/live/index.m3u8')?.directType).toBe('hls');
  });

  test('rejects unsafe or unsupported urls', () => {
    expect(parseVideoUrl('javascript:alert(1)')).toBeNull();
    expect(parseVideoUrl('https://example.com/film')).toBeNull();
    expect(parseVideoUrl('not a url')).toBeNull();
    expect(parseVideoUrl('')).toBeNull();
  });

  test('every known provider is synced', () => {
    expect(providerSupportsSync('youtube')).toBe(true);
    expect(providerSupportsSync('vimeo')).toBe(true);
    expect(providerSupportsSync('direct')).toBe(true);
    expect(providerSupportsSync('rutube')).toBe(true);
    expect(providerSupportsSync('unknown')).toBe(false);
  });
  test('direct files cannot target the viewer LAN', () => {
    expect(parseVideoUrl('http://192.168.1.10/cam.mp4')).toBeNull();
    expect(parseVideoUrl('http://10.0.0.5:8080/x.mp4')).toBeNull();
    expect(parseVideoUrl('https://router.local/video.mp4')).toBeNull();
    expect(parseVideoUrl('http://169.254.169.254/latest.mp4')).toBeNull();
    expect(parseVideoUrl('https://example.com/clip.mp4')).not.toBeNull();
  });
});
