# My Videos

A calm, parent-curated video library for Malia. Parents save videos to an unlisted YouTube playlist; the app shows only those videos, plays one at a time and returns to the library when the video ends. It has no YouTube feed, search, comments or autoplay into the next video.

**Status: Stage 1** (library, sync from one playlist, single-video playback, return to the library at the end).

## How it works

```
iPad Safari ──► Netlify (static site in public/)
                 └─ /api/library  ─► Netlify Function ─► YouTube Data API v3
                                        (API key + playlist ID live only on the server)
Tap a video ──► official YouTube IFrame Player (youtube-nocookie.com), one video only
Video ends  ──► player destroyed ─► back to the library
```

- **No framework, no build step, no npm dependencies.** Vanilla HTML/CSS/JS in `public/`, one function in `netlify/functions/library.mjs`, YouTube logic in `netlify/lib/youtube.mjs`.
- **Sync.** The library is fetched when the app opens, every 60 s while it's visible (not while a video is playing), when the app comes back to the foreground, and from the refresh button. Additions, removals and reordering in YouTube show up without a redeploy.
- **Caching and quota.** Netlify's CDN shares one response for 60 s across all devices, and each function instance also keeps 55 s in memory. A refresh costs about 2 quota units per 50 videos, against a free daily quota of 10,000. If YouTube fails, the last good list is served. The iPad also keeps the last list so the library appears instantly.
- **Unplayable videos are hidden:** deleted, private, embedding disabled, age-restricted and upcoming live streams. Playlist order is kept, and the same video saved twice shows once.
- **The key can't be misused.** The playlist ID comes only from server config, and query parameters are ignored, so nobody can use the API key to read other playlists. The key is sent in a header, never in a URL.
- **Playback.** It starts only after a tap, with `rel=0`. Double taps are ignored. Active time counts only while the video is actually playing, not while paused or buffering. On `ENDED`, or within 0.3 s of the end as a backup check, the player is destroyed and the library returns. **Back to My Videos**, the browser back gesture and Esc all close it too. Each session triggers a `myvideos:session-end` event with id, title, active seconds and whether it was completed. That event is the hook for viewing history (Stage 3) and Home Assistant (Stage 4).

## Setup

### 1. Google Cloud: YouTube Data API key

1. Go to <https://console.cloud.google.com/> and create a project, for example "My Videos".
2. Open **APIs & Services → Library**, search for **YouTube Data API v3** and click **Enable**.
3. Open **APIs & Services → Credentials → Create credentials → API key**.
4. Click the new key, then:
   - **API restrictions → Restrict key → YouTube Data API v3 only.**
   - **Application restrictions → None.** The key is only used from Netlify's servers, so restrictions by website (HTTP referrer) or IP address don't fit; Netlify has no fixed outbound IPs. The key never reaches the browser.
5. Copy the key.

No OAuth or consent screen is needed. An API key can read **unlisted** playlists by ID; only **private** playlists need OAuth. Keep the playlists *unlisted*, not private.

### 2. The YouTube playlist

On YouTube (phone or computer): save a video → **Save → New playlist**, then set visibility to **Unlisted**. Open the playlist and copy its URL (`https://www.youtube.com/playlist?list=PL…`). Julia can add videos as a collaborator: on the playlist, **⋯ → Collaborate**.

### 3. GitHub

Code lives in the public repo `newweststudios/MaliaTube`. That's safe because no keys, PINs or playlist IDs are ever committed; they live only in Netlify's environment variables. Repo visibility doesn't affect the website either way: whatever Netlify deploys is reachable by anyone who has the URL. See "Family-only access" below.

### 4. Netlify

1. <https://app.netlify.com> → **Add new site → Import an existing project → GitHub** → pick the repo.
2. The build settings come from `netlify.toml` (publish `public`, functions `netlify/functions`). There's no build command.
3. **Site configuration → Environment variables**, scope *Functions*:
   - `YOUTUBE_API_KEY`: the key from step 1
   - `YOUTUBE_PLAYLIST_ID`: the playlist URL or ID
4. Deploy. Open `https://<your-site>.netlify.app/api/library` and you should see the videos as JSON.
5. Every push to `main` redeploys. Playlist changes need no redeploy.

### 5. On the iPad

Open the site in Safari. Add to Home Screen comes in Stage 3 with the manifest and icon; until then it works as a bookmark.

## Local development

No Node needed for UI work:

```bash
python3 scripts/dev_server.py
```

This serves the app with sample videos at <http://localhost:8888> and the unit tests at <http://localhost:8888/tests/>. `--fixture empty` shows the empty state; `--fail` simulates an API outage.

To run against the real YouTube API locally, install Node and the Netlify CLI, copy `.env.example` to `.env`, then run `netlify dev`.

## Family-only access

The deployed site is public by URL. It's not indexed (it sends `noindex` and is unlisted), but anyone with the link could see the video list. Options:

- **Stage 2 (planned): a family passcode gate.** An edge function checks a signed, long-lived cookie before serving anything. Each device is set up once with the passcode.
- **Netlify site password protection.** One shared password, built in, but it needs a paid Netlify plan.

## Known limits (to verify on a real iPad)

- The official YouTube player still has YouTube branding, a YouTube logo link, a "more videos" overlay when paused and creator end screens near the end. This app doesn't hide or block them (YouTube's API policies forbid it). The app closes the player the moment the video ends, but it is **not escape-proof**. Guided Access (Settings → Accessibility) can lock the iPad to Safari or the home-screen app.
- iOS may ignore autoplay, so she may need to tap play once.
- In iOS native fullscreen, the end-of-video close still runs. This needs a test on the device.
- AirPlay to Apple TV from the embedded player, Screen Time and Guided Access behaviour: **not tested yet** (Stage 3).

## Roadmap

- **Stage 2:** multiple playlists and categories, a parent area with a server-checked PIN and rate limiting, single and bulk URL import (including youtu.be and Shorts), shared settings stored in Netlify Blobs, and the family passcode gate.
- **Stage 3:** viewing history, watch-once mode, temporary queues, a PWA manifest and icons, and iPad/AirPlay/Guided Access testing.
- **Stage 4:** an optional Home Assistant integration through an authenticated webhook (HA credentials never exposed).
