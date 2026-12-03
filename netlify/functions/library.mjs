// GET /api/library — the approved video list.
// The playlist ID comes only from server-side config, so nobody can use our API key
// to read other playlists. Query parameters are ignored.

import { fetchPlaylistVideos, normalizePlaylistId } from '../lib/youtube.mjs';

const FRESH_MS = 55_000; // per-instance memory cache; the CDN cache below is shared

let cached = null; // { at, payload }

function json(payload, status = 200, extraHeaders = {}) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      // Browsers always revalidate; Netlify's CDN shares one copy for 60 s across devices.
      'Cache-Control': 'public, max-age=0, must-revalidate',
      'Netlify-CDN-Cache-Control': 'public, durable, s-maxage=60, stale-while-revalidate=120',
      'X-Content-Type-Options': 'nosniff',
      ...extraHeaders,
    },
  });
}

export default async (req) => {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    return json({ error: 'Method not allowed' }, 405, { Allow: 'GET, HEAD', 'Cache-Control': 'no-store' });
  }

  const apiKey = process.env.YOUTUBE_API_KEY;
  const playlistId = normalizePlaylistId(process.env.YOUTUBE_PLAYLIST_ID);
  if (!apiKey || !playlistId) {
    console.error('library: YOUTUBE_API_KEY or YOUTUBE_PLAYLIST_ID is not set');
    return json({ error: 'The video library is not configured yet.' }, 500, { 'Cache-Control': 'no-store', 'Netlify-CDN-Cache-Control': 'no-store' });
  }

  if (cached && Date.now() - cached.at < FRESH_MS) return json(cached.payload);

  try {
    const { videos, skipped } = await fetchPlaylistVideos(playlistId, apiKey);
    if (skipped.length) console.info('library: skipped', JSON.stringify(skipped));
    const payload = { videos, unavailableCount: skipped.length, updatedAt: new Date().toISOString() };
    cached = { at: Date.now(), payload };
    return json(payload);
  } catch (err) {
    console.error('library:', err.message);
    if (cached) return json({ ...cached.payload, stale: true });
    return json({ error: 'Could not load videos right now.' }, 502, { 'Cache-Control': 'no-store', 'Netlify-CDN-Cache-Control': 'no-store' });
  }
};

export const config = { path: '/api/library' };
