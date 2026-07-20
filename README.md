# youtube-mcp

MCP server for analyzing and cleaning up your YouTube playlists. Built with [Bun](https://bun.sh) and TypeScript (Bun runs the TypeScript directly; there is no build step), in the same style as `airbnb-mcp`.

Unlike Airbnb, managing your own playlists has no unauthenticated path — this uses the [YouTube Data API v3](https://developers.google.com/youtube/v3) with OAuth. One-time setup below; after that the server refreshes its token automatically.

**Watch Later is special:** the official API has returned an empty list for it since 2016, so the Watch Later tools instead use InnerTube (the internal API youtube.com itself uses) authenticated with your browser cookies — same "use what the site uses" spirit as airbnb-mcp. That needs a second one-time step (`bun run cookies`).

## Tools

### `youtube_list_playlists`
List your playlists: title, privacy, item count, URL. 50 per page via `pageToken`.

### `youtube_get_playlist_items`
One page (50) of videos in a playlist, enriched with duration, view count, and availability. Deleted/private/unavailable videos are flagged (`status`) — the main thing you want when cleaning up. Duplicates are found by comparing `videoId` across pages. Each item includes the `playlistItemId` needed for removal.

### `youtube_remove_playlist_items`
Remove entries by `playlistItemId` (destructive; the assistant should confirm before calling). **Each removal costs 50 quota units** — see quota notes below.

### `youtube_add_playlist_item`
Add a video to a playlist (optionally at a position). Combined with remove, this moves videos between playlists. Also 50 units.

### `youtube_update_playlist`
Rename a playlist or change its description/privacy.

### `youtube_get_watch_later` *(cookies)*
List Watch Later, ~100 items per page via `continuationToken`. Each item has a `setVideoId` (the playlist-entry ID used for removal), duration, availability status, and fuzzy view count / publish age ("50K views", "2 weeks ago") — enough for trend analysis without extra API calls. Since Watch Later is ordered newest-save-first and a save can't predate the video's publish date, a running max of publish dates from the bottom of the list up gives an estimated save-date timeline.

### `youtube_remove_watch_later_items` *(cookies)*
Remove entries from Watch Later by `setVideoId`, batched in a single request. No API quota cost — Watch Later cleanup isn't subject to the 50-units-per-write limit.

### `youtube_create_playlist` *(cookies)*
Create a playlist (private by default), optionally seeded with videos. No quota cost.

### `youtube_add_playlist_items_bulk` *(cookies)*
Batch-add videos to a playlist in one request. No quota cost — use this instead of `youtube_add_playlist_item` when moving more than a handful of videos.

## Setup

### 1. Google Cloud OAuth client (one time)

1. Go to [Google Cloud Console](https://console.cloud.google.com/) and create (or pick) a project.
2. **APIs & Services → Library** → enable **YouTube Data API v3**.
3. **APIs & Services → OAuth consent screen** → configure (External is fine), add yourself as a test user.
4. **APIs & Services → Credentials → Create Credentials → OAuth client ID** → type **Desktop app**.
5. Download the client JSON and save it to `~/.config/youtube-mcp/oauth-client.json`
   (or set `GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET` env vars instead).

### 2. Authorize

```bash
bun install
bun run auth
```

Opens a browser for Google consent and saves a refresh token to `~/.config/youtube-mcp/token.json` (0600). The requested scope is `youtube.force-ssl` (manage your YouTube account) — needed to delete playlist items.

### 3. Cookies for Watch Later (optional)

```bash
bun run cookies                 # reads your Chrome session via yt-dlp
bun run cookies safari          # or firefox, brave, edge, ...
bun run cookies agent-browser   # from an agent-browser session you logged into
```

The default path uses `yt-dlp --cookies-from-browser` to decrypt your browser's cookie store (macOS prompts once for Keychain access); you must be logged in to YouTube in that browser. Only youtube.com cookies are kept, saved to `~/.config/youtube-mcp/cookies.txt` (0600). Cookies eventually expire or get rotated — if the Watch Later tools start failing with auth errors, just re-run the export.

Why not AppleScript? Scripting a browser only exposes `document.cookie`, which excludes the HttpOnly cookies (`SID`, `HSID`, `SSID`) that InnerTube auth requires.

### 4. Register with Claude Code

```bash
claude mcp add youtube -- bun run /path/to/youtube-mcp/src/index.ts
```

Or any MCP client via stdio:

```json
{
  "mcpServers": {
    "youtube": {
      "command": "bun",
      "args": ["run", "/path/to/youtube-mcp/src/index.ts"]
    }
  }
}
```

## Quota

The YouTube Data API has a **10,000 units/day** default quota. Reads are cheap (1 unit per page), but **writes cost 50 units each** — a hard ceiling of ~190 removals/additions per day (leaving room for reads). Large cleanups may need to span days, or request a quota increase in Google Cloud.

## Development

```bash
bun run smoke       # read-only test against the real API (requires auth)
bun run typecheck   # tsc --noEmit
```

## Caveats

- `videos.list` omits deleted videos and other people's private videos, so their `status` is inferred from the placeholder title YouTube leaves in the playlist ("Deleted video" / "Private video").
- Watch Later support scrapes InnerTube, which is unofficial — if YouTube changes their response structure, the tools return a diagnostic error pointing at where the JSON path broke (see `diagnoseJsonPath` in `src/util.ts`). History (`HL`) remains unsupported.
- Your cookies are account-level credentials: `cookies.txt` can do anything your YouTube session can. It stays local (0600) and is only ever sent to youtube.com, but treat the file accordingly.
- Token, OAuth client, and cookies live in `~/.config/youtube-mcp/` (override with `YOUTUBE_MCP_CONFIG_DIR`).
