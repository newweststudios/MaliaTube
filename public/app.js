// MaliaTube — library + single-video player. No frameworks, no trackers.

const REFRESH_MS = 60_000;
const CACHE_KEY = 'myvideos.library.v1';
const PLAYER_HOST = 'https://www.youtube-nocookie.com';
const END_GUARD_S = 0.3; // close this close to the end, before YouTube's end screen

const $ = (id) => document.getElementById(id);
const el = {
  library: $('library'), grid: $('grid'), summary: $('summary'), notice: $('notice'),
  loading: $('loading'), empty: $('empty'), caughtUp: $('caught-up'), refresh: $('refresh'),
  watch: $('watch'), watchTitle: $('watch-title'), frame: $('frame'), back: $('back'),
  watchError: $('watch-error'), errorBack: $('error-back'),
};

let videos = [];
let signature = null;
let refreshing = null;
let lastLoadOk = false;

// ---------------------------------------------------------------- helpers

function formatDuration(total) {
  if (!total) return '';
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = String(total % 60).padStart(2, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${s}` : `${m}:${s}`;
}

function formatTotal(total) {
  const mins = Math.round(total / 60);
  if (mins < 60) return `${mins} min`;
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  return m ? `${h} hr ${m} min` : `${h} hr`;
}

function readCache() {
  try { return JSON.parse(localStorage.getItem(CACHE_KEY)) || null; } catch { return null; }
}
function writeCache(data) {
  try { localStorage.setItem(CACHE_KEY, JSON.stringify(data)); } catch { /* private mode */ }
}

// ---------------------------------------------------------------- library

function render(list) {
  const next = list.map((v) => `${v.id}|${v.title}|${v.duration}`).join('\n');
  if (next === signature) return;
  signature = next;
  videos = list;

  el.grid.replaceChildren(...list.map((v, i) => {
    const li = document.createElement('li');
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'card';
    btn.dataset.id = v.id;
    btn.style.animationDelay = `${Math.min(i, 12) * 30}ms`;

    const thumb = document.createElement('div');
    thumb.className = 'thumb';
    const img = document.createElement('img');
    img.alt = '';
    img.loading = i < 6 ? 'eager' : 'lazy';
    img.decoding = 'async';
    const sources = (v.thumbnails || []).filter((t) => t.width);
    if (sources.length) {
      img.srcset = sources.map((t) => `${t.url} ${t.width}w`).join(', ');
      img.sizes = '(max-width: 640px) 100vw, (max-width: 1100px) 50vw, 400px';
    }
    img.src = v.thumbnails?.[0]?.url || `https://i.ytimg.com/vi/${encodeURIComponent(v.id)}/hqdefault.jpg`;
    img.addEventListener('load', () => img.classList.add('loaded'), { once: true });
    if (img.complete) img.classList.add('loaded');
    thumb.append(img);
    if (v.duration) {
      const d = document.createElement('span');
      d.className = 'duration';
      d.textContent = formatDuration(v.duration);
      thumb.append(d);
    }

    const meta = document.createElement('div');
    meta.className = 'meta';
    const title = document.createElement('p');
    title.className = 'title';
    title.textContent = v.title;
    meta.append(title);
    if (v.channel) {
      const ch = document.createElement('p');
      ch.className = 'channel';
      ch.textContent = v.channel;
      meta.append(ch);
    }

    btn.append(thumb, meta);
    btn.setAttribute('aria-label', `${v.title}${v.duration ? `, ${formatDuration(v.duration)}` : ''}`);
    li.append(btn);
    return li;
  }));

  const total = list.reduce((s, v) => s + (v.duration || 0), 0);
  el.summary.textContent = list.length
    ? `${list.length} video${list.length === 1 ? '' : 's'}${total ? ` · ${formatTotal(total)}` : ''}`
    : '';
  el.loading.hidden = true;
  el.empty.hidden = list.length > 0;
  el.caughtUp.hidden = list.length === 0;
}

function showNotice(text) {
  el.notice.textContent = text || '';
  el.notice.hidden = !text;
}

async function refresh({ manual = false } = {}) {
  if (refreshing) return refreshing;
  el.refresh.classList.add('spinning');
  refreshing = (async () => {
    try {
      const res = await fetch('/api/library', { cache: 'no-store', headers: { Accept: 'application/json' } });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !Array.isArray(data.videos)) throw new Error(data.error || `HTTP ${res.status}`);
      render(data.videos);
      writeCache({ videos: data.videos, savedAt: Date.now() });
      lastLoadOk = true;
      showNotice(data.stale ? 'Showing saved videos — couldn’t check for new ones just now.' : '');
    } catch (err) {
      console.warn('refresh failed:', err.message);
      lastLoadOk = false;
      if (videos.length) {
        if (manual) showNotice('Couldn’t check for new videos. Showing the ones saved on this device.');
      } else {
        el.loading.hidden = true;
        showNotice('Couldn’t load videos. Check the internet connection and tap refresh.');
      }
    } finally {
      // Keep the spin visible long enough to read as feedback.
      setTimeout(() => el.refresh.classList.remove('spinning'), manual ? 500 : 0);
      refreshing = null;
    }
  })();
  return refreshing;
}

// ---------------------------------------------------------------- player

let ytReady = null;
function loadYouTubeApi() {
  if (window.YT?.Player) return Promise.resolve();
  if (ytReady) return ytReady;
  ytReady = new Promise((resolve, reject) => {
    const prev = window.onYouTubeIframeAPIReady;
    window.onYouTubeIframeAPIReady = () => { prev?.(); resolve(); };
    const s = document.createElement('script');
    s.src = 'https://www.youtube.com/iframe_api';
    s.async = true;
    s.onerror = () => { ytReady = null; reject(new Error('Could not load the YouTube player')); };
    document.head.append(s);
  });
  return ytReady;
}

const session = {
  player: null,
  video: null,
  timer: null,
  state: -1,
  activeMs: 0,
  lastTick: 0,
  closing: false,
};

function isPlaying() { return window.YT && session.state === YT.PlayerState.PLAYING; }

function tick() {
  const now = performance.now();
  if (isPlaying() && session.lastTick) session.activeMs += now - session.lastTick;
  session.lastTick = isPlaying() ? now : 0;

  // Belt and braces: close just before the end in case ENDED arrives late.
  const p = session.player;
  if (isPlaying() && p?.getDuration && p?.getCurrentTime) {
    const d = p.getDuration();
    const t = p.getCurrentTime();
    if (d > 1 && t >= d - END_GUARD_S) closePlayer('ended');
  }
}

function onStateChange(e) {
  tick(); // bank time under the previous state first
  session.state = e.data;
  session.lastTick = isPlaying() ? performance.now() : 0;
  if (e.data === YT.PlayerState.ENDED) closePlayer('ended');
}

function onPlayerError(e) {
  // 2 bad id · 5 HTML5 error · 100 removed/private · 101/150 embedding disabled · 153 missing referrer
  console.warn('player error', e.data);
  session.state = -1;
  session.lastTick = 0;
  el.watchError.hidden = false;
  el.errorBack.focus();
}

async function openVideo(id) {
  if (session.player || session.video) return; // ignore double taps
  const video = videos.find((v) => v.id === id);
  if (!video) return;

  Object.assign(session, { video, state: -1, activeMs: 0, lastTick: 0, closing: false });
  session.scrollY = window.scrollY;
  el.watchTitle.textContent = video.title;
  el.watchError.hidden = true;
  el.frame.replaceChildren(Object.assign(document.createElement('div'), { id: 'yt-mount' }));
  el.watch.hidden = false;
  el.library.setAttribute('aria-hidden', 'true');
  el.library.inert = true;
  history.pushState({ watching: id }, '');
  el.back.focus();

  try {
    await loadYouTubeApi();
  } catch {
    onPlayerError({ data: 'api' });
    return;
  }
  if (session.video !== video || session.closing) return; // closed while loading

  session.player = new YT.Player('yt-mount', {
    host: PLAYER_HOST,
    videoId: video.id,
    width: '100%',
    height: '100%',
    playerVars: {
      autoplay: 1,        // she just tapped it; iOS may still require a tap on the player
      playsinline: 1,
      rel: 0,             // related videos limited to the same channel
      fs: 1,
      iv_load_policy: 3,  // no annotations
      enablejsapi: 1,
      origin: location.origin,
    },
    events: {
      onReady: (e) => { try { e.target.playVideo(); } catch { /* user can tap play */ } },
      onStateChange,
      onError: onPlayerError,
    },
  });
  session.timer = setInterval(tick, 1000);
}

function exitFullscreen() {
  try {
    if (document.fullscreenElement) document.exitFullscreen?.();
    else if (document.webkitFullscreenElement) document.webkitExitFullscreen?.();
  } catch { /* nothing to exit */ }
}

function closePlayer(reason = 'back') {
  if (!session.video || session.closing) return;
  session.closing = true;
  tick();
  clearInterval(session.timer);

  const p = session.player;
  const summary = {
    id: session.video.id,
    title: session.video.title,
    activeSeconds: Math.round(session.activeMs / 1000),
    completed: reason === 'ended',
    endedAt: new Date().toISOString(),
  };
  exitFullscreen();
  try { p?.stopVideo?.(); p?.destroy?.(); } catch { /* already gone */ }
  el.frame.replaceChildren();

  const id = session.video.id;
  Object.assign(session, { player: null, video: null, timer: null, state: -1, lastTick: 0 });

  el.watch.hidden = true;
  el.library.removeAttribute('aria-hidden');
  el.library.inert = false;
  window.scrollTo(0, session.scrollY || 0);
  el.grid.querySelector(`[data-id="${CSS.escape(id)}"]`)?.focus({ preventScroll: true });
  if (history.state?.watching) history.back();

  // Hook for viewing history (Stage 3) and Home Assistant (Stage 4).
  window.dispatchEvent(new CustomEvent('myvideos:session-end', { detail: summary }));

  // A playlist change may have happened while watching.
  refresh();
}

// ---------------------------------------------------------------- wiring

el.grid.addEventListener('click', (e) => {
  const card = e.target.closest('.card');
  if (card) openVideo(card.dataset.id);
});
el.back.addEventListener('click', () => closePlayer('back'));
el.errorBack.addEventListener('click', () => closePlayer('error'));
el.refresh.addEventListener('click', () => refresh({ manual: true }));
window.addEventListener('popstate', () => { if (session.video) closePlayer('back'); });
document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && session.video) closePlayer('back'); });

// Poll only while visible and not watching; check right away when the app comes back.
setInterval(() => {
  if (document.visibilityState === 'visible' && !session.video) refresh();
}, REFRESH_MS);
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible' && !session.video) refresh();
});

// Start: show what this device saw last, then fetch fresh.
if (history.state?.watching) history.replaceState(null, '');
const saved = readCache();
if (saved?.videos?.length) render(saved.videos);
else el.loading.hidden = false;
refresh();

// Exposed for debugging in the console only.
window.myVideos = { refresh, get videos() { return videos; }, get lastLoadOk() { return lastLoadOk; }, get player() { return session.player; } };
