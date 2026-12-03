// Tests for netlify/lib/youtube.mjs with a fake YouTube API.
// Run in a browser via /tests/ on the dev server.

import { fetchPlaylistVideos, parseIsoDuration, normalizePlaylistId, YouTubeError } from '../netlify/lib/youtube.mjs';

const vid = (id, { embeddable = true, privacy = 'unlisted', upload = 'processed', duration = 'PT3M5S', ytRating, live = 'none' } = {}) => ({
  id,
  snippet: {
    title: `Title ${id}`,
    channelTitle: 'Channel',
    liveBroadcastContent: live,
    thumbnails: {
      medium: { url: `https://i.ytimg.com/vi/${id}/mqdefault.jpg`, width: 320, height: 180 },
      high: { url: `https://i.ytimg.com/vi/${id}/hqdefault.jpg`, width: 480, height: 360 },
    },
  },
  contentDetails: { duration, ...(ytRating ? { contentRating: { ytRating } } : {}) },
  status: { embeddable, privacyStatus: privacy, uploadStatus: upload },
});

function fakeApi({ playlistPages, videos, failWith }) {
  const calls = [];
  const fetchImpl = async (url, init) => {
    const u = new URL(url);
    calls.push({ path: u.pathname, params: Object.fromEntries(u.searchParams), headers: init?.headers || {} });
    if (failWith) return new Response(JSON.stringify({ error: { errors: [{ reason: failWith }] } }), { status: 403 });
    if (u.pathname.endsWith('/playlistItems')) {
      const idx = Number(u.searchParams.get('pageToken') || 0);
      const page = playlistPages[idx];
      return Response.json({ items: page, ...(idx + 1 < playlistPages.length ? { nextPageToken: String(idx + 1) } : {}) });
    }
    const ids = u.searchParams.get('id').split(',');
    return Response.json({ items: videos.filter((v) => ids.includes(v.id)) });
  };
  return { fetchImpl, calls };
}

const item = (videoId, position) => ({ snippet: { position }, contentDetails: { videoId } });

export const tests = {
  'parses ISO 8601 durations'(assert) {
    assert.equal(parseIsoDuration('PT3M5S'), 185);
    assert.equal(parseIsoDuration('PT1H2M3S'), 3723);
    assert.equal(parseIsoDuration('PT45S'), 45);
    assert.equal(parseIsoDuration('P1DT1S'), 86401);
    assert.equal(parseIsoDuration('P0D'), 0);
    assert.equal(parseIsoDuration(undefined), 0);
  },

  'accepts playlist IDs and playlist URLs'(assert) {
    assert.equal(normalizePlaylistId('PLabcdefghij123'), 'PLabcdefghij123');
    assert.equal(normalizePlaylistId(' https://www.youtube.com/playlist?list=PLxyz_123-abc '), 'PLxyz_123-abc');
    assert.equal(normalizePlaylistId('https://youtube.com/watch?v=abc&list=PLq'), 'PLq');
    assert.equal(normalizePlaylistId('not a playlist!'), '');
    assert.equal(normalizePlaylistId(''), '');
  },

  async 'keeps playlist order and skips unplayable videos'(assert) {
    const { fetchImpl } = fakeApi({
      playlistPages: [[item('c', 2), item('a', 0), item('gone', 3), item('b', 1), item('noembed', 4), item('priv', 5), item('age', 6), item('soon', 7), item('a', 8)]],
      videos: [vid('a'), vid('b', { duration: 'PT1H' }), vid('c'), vid('noembed', { embeddable: false }), vid('priv', { privacy: 'private' }), vid('age', { ytRating: 'ytAgeRestricted' }), vid('soon', { live: 'upcoming' })],
    });
    const { videos, skipped } = await fetchPlaylistVideos('PL1', 'KEY', fetchImpl);
    assert.deepEqual(videos.map((v) => v.id), ['a', 'b', 'c']);
    assert.equal(videos[1].duration, 3600);
    assert.equal(videos[0].title, 'Title a');
    assert.equal(videos[0].thumbnails[0].width, 480, 'widest thumbnail first');
    assert.deepEqual(skipped.map((s) => `${s.id}:${s.reason}`), ['gone:deleted-or-private', 'noembed:not-embeddable', 'priv:private', 'age:age-restricted', 'soon:upcoming-live']);
  },

  async 'follows pagination and batches video lookups by 50'(assert) {
    const ids = Array.from({ length: 120 }, (_, i) => `v${i}`);
    const pages = [ids.slice(0, 50), ids.slice(50, 100), ids.slice(100)].map((p, pi) => p.map((id, i) => item(id, pi * 50 + i)));
    const { fetchImpl, calls } = fakeApi({ playlistPages: pages, videos: ids.map((id) => vid(id)) });
    const { videos } = await fetchPlaylistVideos('PL1', 'KEY', fetchImpl);
    assert.equal(videos.length, 120);
    assert.equal(videos[119].id, 'v119');
    assert.equal(calls.filter((c) => c.path.endsWith('/playlistItems')).length, 3);
    const videoCalls = calls.filter((c) => c.path.endsWith('/videos'));
    assert.equal(videoCalls.length, 3);
    assert.ok(videoCalls.every((c) => c.params.id.split(',').length <= 50));
  },

  async 'sends the key in a header, never in the URL'(assert) {
    const { fetchImpl, calls } = fakeApi({ playlistPages: [[item('a', 0)]], videos: [vid('a')] });
    await fetchPlaylistVideos('PL1', 'SECRET', fetchImpl);
    assert.ok(calls.every((c) => !('key' in c.params)));
    assert.ok(calls.every((c) => c.headers['X-Goog-Api-Key'] === 'SECRET'));
  },

  async 'empty playlist returns no videos'(assert) {
    const { fetchImpl, calls } = fakeApi({ playlistPages: [[]], videos: [] });
    const { videos } = await fetchPlaylistVideos('PL1', 'KEY', fetchImpl);
    assert.equal(videos.length, 0);
    assert.equal(calls.filter((c) => c.path.endsWith('/videos')).length, 0);
  },

  async 'API errors surface as YouTubeError without the key'(assert) {
    const { fetchImpl } = fakeApi({ failWith: 'quotaExceeded' });
    try {
      await fetchPlaylistVideos('PL1', 'SECRET', fetchImpl);
      assert.ok(false, 'should throw');
    } catch (err) {
      assert.ok(err instanceof YouTubeError);
      assert.equal(err.reason, 'quotaExceeded');
      assert.ok(!err.message.includes('SECRET'));
    }
  },
};
