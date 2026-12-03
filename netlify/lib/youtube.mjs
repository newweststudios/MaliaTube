// Reads an approved YouTube playlist with the YouTube Data API v3.
// Uses only `fetch`, so it runs in Netlify Functions and in the browser test page.

const API = 'https://www.googleapis.com/youtube/v3';
const MAX_PAGES = 20; // 20 × 50 = up to 1,000 videos per playlist

export class YouTubeError extends Error {
  constructor(message, status, reason) {
    super(message);
    this.name = 'YouTubeError';
    this.status = status;
    this.reason = reason;
  }
}

/** "PT1H2M3S" → 3723 seconds. Returns 0 for live/unknown ("P0D"). */
export function parseIsoDuration(iso) {
  const m = /^P(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/.exec(iso || '');
  if (!m) return 0;
  const [, d = 0, h = 0, min = 0, s = 0] = m;
  return Number(d) * 86400 + Number(h) * 3600 + Number(min) * 60 + Number(s);
}

/** Accepts a bare playlist ID or any YouTube URL containing ?list=… */
export function normalizePlaylistId(input) {
  const value = String(input || '').trim();
  if (!value) return '';
  try {
    const list = new URL(value).searchParams.get('list');
    if (list) return list;
  } catch { /* not a URL */ }
  return /^[A-Za-z0-9_-]{10,64}$/.test(value) ? value : '';
}

async function getJson(path, params, apiKey, fetchImpl) {
  const url = `${API}/${path}?${new URLSearchParams(params)}`;
  // Key goes in a header so it never appears in URLs or logs.
  const res = await fetchImpl(url, { headers: { 'X-Goog-Api-Key': apiKey, Accept: 'application/json' } });
  let body = null;
  try { body = await res.json(); } catch { /* empty or non-JSON */ }
  if (!res.ok) {
    const reason = body?.error?.errors?.[0]?.reason || body?.error?.status || 'unknown';
    throw new YouTubeError(`YouTube API ${path} failed (${res.status} ${reason})`, res.status, reason);
  }
  return body || {};
}

function pickThumbnails(thumbs = {}) {
  // Widest first; the client builds a srcset from these.
  return ['maxres', 'standard', 'high', 'medium']
    .map((k) => thumbs[k])
    .filter((t) => t && t.url)
    .map((t) => ({ url: t.url, width: t.width || 0 }));
}

/** Why a video can't be shown, or null if it's playable in an embed. */
export function unavailableReason(video) {
  if (!video) return 'deleted-or-private';
  const status = video.status || {};
  if (status.privacyStatus === 'private') return 'private';
  if (status.uploadStatus && !['processed', 'uploaded'].includes(status.uploadStatus)) return `upload-${status.uploadStatus}`;
  if (status.embeddable === false) return 'not-embeddable';
  if (video.contentDetails?.contentRating?.ytRating === 'ytAgeRestricted') return 'age-restricted';
  if (video.snippet?.liveBroadcastContent === 'upcoming') return 'upcoming-live';
  return null;
}

/**
 * Returns the playlist's playable videos in playlist order, plus the ones skipped and why.
 * Costs 1 quota unit per 50 playlist items + 1 per 50 videos.
 */
export async function fetchPlaylistVideos(playlistId, apiKey, fetchImpl = fetch) {
  if (!playlistId) throw new YouTubeError('No playlist configured', 500, 'config');
  if (!apiKey) throw new YouTubeError('No API key configured', 500, 'config');

  const items = [];
  let pageToken = '';
  let pages = 0;
  do {
    const params = { part: 'snippet,contentDetails', playlistId, maxResults: '50' };
    if (pageToken) params.pageToken = pageToken;
    const data = await getJson('playlistItems', params, apiKey, fetchImpl);
    items.push(...(data.items || []));
    pageToken = data.nextPageToken || '';
    pages += 1;
  } while (pageToken && pages < MAX_PAGES);

  items.sort((a, b) => (a.snippet?.position ?? 0) - (b.snippet?.position ?? 0));

  const ids = [...new Set(items.map((i) => i.contentDetails?.videoId).filter(Boolean))];
  const details = new Map();
  for (let i = 0; i < ids.length; i += 50) {
    const batch = ids.slice(i, i + 50);
    const data = await getJson('videos', { part: 'snippet,contentDetails,status', id: batch.join(','), maxResults: '50' }, apiKey, fetchImpl);
    for (const v of data.items || []) details.set(v.id, v);
  }

  const videos = [];
  const skipped = [];
  const seen = new Set();
  for (const item of items) {
    const id = item.contentDetails?.videoId;
    if (!id || seen.has(id)) continue; // same video saved twice: keep the first
    seen.add(id);
    const v = details.get(id);
    const reason = unavailableReason(v);
    if (reason) {
      skipped.push({ id, reason });
      continue;
    }
    videos.push({
      id,
      title: v.snippet.title,
      channel: v.snippet.channelTitle || '',
      duration: parseIsoDuration(v.contentDetails?.duration),
      thumbnails: pickThumbnails(v.snippet.thumbnails),
    });
  }
  return { videos, skipped };
}
