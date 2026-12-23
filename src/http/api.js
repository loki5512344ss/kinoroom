import { isIP } from 'node:net';

const TRUST_PROXY = process.env.TRUST_PROXY === '1';
const SPONSOR_TTL = 10 * 60 * 1000;
const SPONSOR_CACHE_LIMIT = 500;
const SPONSOR_CATEGORIES = ['sponsor', 'selfpromo', 'interaction'];
const sponsorCache = new Map();

export function clientIp(req, srv) {
  if (TRUST_PROXY) {
    // The left-most hop is attacker-controlled; the right-most one is our proxy.
    const hops = (req.headers.get('x-forwarded-for') || '')
      .split(',')
      .map((hop) => hop.trim())
      .filter(Boolean);
    const candidate = hops[hops.length - 1];
    if (candidate && isIP(candidate)) return candidate;
  }
  return srv.requestIP(req)?.address || 'unknown';
}

export function sameOrigin(req) {
  const origin = req.headers.get('origin');
  if (!origin) return true;
  try {
    return new URL(origin).host === req.headers.get('host');
  } catch {
    return false;
  }
}

export async function getSponsorSegments(videoId) {
  const cached = sponsorCache.get(videoId);
  if (cached && Date.now() - cached.at < SPONSOR_TTL) return cached.segments;
  while (sponsorCache.size >= SPONSOR_CACHE_LIMIT) sponsorCache.delete(sponsorCache.keys().next().value);

  const categories = encodeURIComponent(JSON.stringify(SPONSOR_CATEGORIES));
  const endpoint = `https://sponsor.ajay.app/api/skipSegments?videoID=${encodeURIComponent(videoId)}&categories=${categories}`;
  let segments = [];
  try {
    const response = await fetch(endpoint, {
      headers: { 'User-Agent': 'KinoRoom/1.0 (+local watch party)' },
      signal: AbortSignal.timeout(4000),
    });
    if (response.ok) {
      const data = await response.json();
      if (Array.isArray(data)) {
        segments = data
          .filter((entry) => Array.isArray(entry.segment) && entry.segment.length === 2)
          .map((entry) => ({
            segment: [Number(entry.segment[0]), Number(entry.segment[1])],
            category: String(entry.category || 'sponsor'),
          }))
          .filter((entry) => Number.isFinite(entry.segment[0]) && Number.isFinite(entry.segment[1]) && entry.segment[1] > entry.segment[0])
          .slice(0, 100);
      }
    }
  } catch {
    // SponsorBlock is optional; a failed lookup must not affect playback.
  }
  sponsorCache.set(videoId, { at: Date.now(), segments });
  return segments;
}
