// Unofficial InnerTube API (what youtube.com itself uses), authenticated with
// browser cookies via SAPISID hash. This is the only way to reach Watch Later —
// the official Data API has returned an empty list for WL since 2016 — and it
// consumes no API quota, so the whole server runs on it.
import { existsSync, readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { diagnoseJsonPath, formatDuration } from "./util";

export const CONFIG_DIR =
  process.env.YOUTUBE_PLAYLIST_MCP_CONFIG_DIR ??
  join(homedir(), ".config", "youtube-playlist-mcp");
export const COOKIES_PATH = join(CONFIG_DIR, "cookies.txt");
const ORIGIN = "https://www.youtube.com";
const CLIENT_VERSION = process.env.YOUTUBE_MCP_CLIENT_VERSION ?? "2.20250310.01.00";
// A Google login can have several YouTube channels. Without this, requests act as the
// default one; `bun run channels` lists the page IDs of the others.
const PAGE_ID = process.env.YOUTUBE_MCP_PAGE_ID;
const USER_AGENT =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) " +
  "Chrome/133.0.0.0 Safari/537.36";

interface CookieJar {
  header: string;
  sapisid: string;
}

let cachedJar: CookieJar | null = null;
let cachedMtimeMs = 0;

const REFRESH_HINT =
  "use the youtube_refresh_cookies tool (or run `bun run cookies` in the " +
  "youtube-playlist-mcp directory)";

// Accepts Netscape cookies.txt (yt-dlp / browser-extension exports) or a raw
// "name=value; name2=value2" Cookie header string. The parsed jar is cached,
// but invalidated whenever the file changes on disk — so a cookie refresh
// takes effect on the next call without restarting the server.
function loadCookies(): CookieJar {
  if (!existsSync(COOKIES_PATH)) {
    cachedJar = null;
    throw new Error(
      `No cookies found at ${COOKIES_PATH}. This server requires browser cookies — ` +
        `${REFRESH_HINT}.`,
    );
  }
  const mtimeMs = statSync(COOKIES_PATH).mtimeMs;
  if (cachedJar && mtimeMs === cachedMtimeMs) return cachedJar;
  cachedJar = null;
  cachedMtimeMs = mtimeMs;
  const text = readFileSync(COOKIES_PATH, "utf8");
  const cookies = new Map<string, string>();
  for (const line of text.split("\n")) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const parts = trimmed.split("\t");
    if (parts.length >= 7 && parts[0]!.includes("youtube.com")) {
      cookies.set(parts[5]!, parts[6]!);
    }
  }
  if (cookies.size === 0 && text.includes("=") && !text.includes("\t")) {
    for (const pair of text.trim().split(/;\s*/)) {
      const eq = pair.indexOf("=");
      if (eq > 0) cookies.set(pair.slice(0, eq), pair.slice(eq + 1));
    }
  }
  const sapisid = cookies.get("SAPISID") ?? cookies.get("__Secure-3PAPISID");
  if (!sapisid) {
    throw new Error(
      `Cookies at ${COOKIES_PATH} are missing SAPISID — the exported session may be logged ` +
        `out. Log in to youtube.com in the browser, then ${REFRESH_HINT}.`,
    );
  }
  cachedJar = {
    header: [...cookies].map(([name, value]) => `${name}=${value}`).join("; "),
    sapisid,
  };
  return cachedJar;
}

function authHeaders(): Record<string, string> {
  const { header, sapisid } = loadCookies();
  const timestamp = Math.floor(Date.now() / 1000);
  const hash = new Bun.CryptoHasher("sha1")
    .update(`${timestamp} ${sapisid} ${ORIGIN}`)
    .digest("hex");
  return {
    "Content-Type": "application/json",
    Cookie: header,
    Authorization: `SAPISIDHASH ${timestamp}_${hash}`,
    Origin: ORIGIN,
    "X-Origin": ORIGIN,
    "X-Youtube-Client-Name": "1",
    "X-Youtube-Client-Version": CLIENT_VERSION,
    "User-Agent": USER_AGENT,
    // YouTube answered 401 to X-Goog-PageId without X-Goog-AuthUser.
    ...(PAGE_ID ? { "X-Goog-PageId": PAGE_ID, "X-Goog-AuthUser": "0" } : {}),
  };
}

async function innertube(endpoint: string, body: object): Promise<any> {
  const res = await fetch(`${ORIGIN}/youtubei/v1/${endpoint}?prettyPrint=false`, {
    method: "POST",
    headers: authHeaders(),
    body: JSON.stringify({
      context: { client: { clientName: "WEB", clientVersion: CLIENT_VERSION, hl: "en" } },
      ...body,
    }),
  });
  const data: any = await res.json().catch(() => null);
  if (!res.ok) {
    const message = data?.error?.message ?? res.statusText;
    const hint =
      res.status === 401 || res.status === 403
        ? ` Your cookies have expired or been revoked — ${REFRESH_HINT}, then retry.`
        : res.status === 404
          ? ` Note: with stale cookies, YouTube treats requests as anonymous, and the user's ` +
            `own private playlists (including WL) 404 as if they don't exist — ${REFRESH_HINT} ` +
            `and retry before concluding the ID is wrong.`
          : "";
    throw new Error(`InnerTube ${endpoint} failed (${res.status}): ${message}.${hint}`);
  }
  // A 200 can still be an anonymous response (public playlists resolve without
  // auth) — fail loudly instead of quietly serving logged-out data.
  const trackingParams = data?.responseContext?.serviceTrackingParams;
  if (Array.isArray(trackingParams)) {
    const loggedIn = trackingParams
      .flatMap((service: any) => service?.params ?? [])
      .find((param: any) => param?.key === "logged_in")?.value;
    if (loggedIn === "0") {
      throw new Error(
        `YouTube treated this request as logged-out — the cookies are stale. ` +
          `${REFRESH_HINT.charAt(0).toUpperCase()}${REFRESH_HINT.slice(1)}, then retry.`,
      );
    }
  }
  return data;
}

const text = (node: any): string | undefined =>
  node?.simpleText ?? node?.runs?.map((run: any) => run.text).join("") ?? undefined;

function mapVideoRenderer(renderer: any) {
  const seconds = renderer.lengthSeconds ? Number(renderer.lengthSeconds) : undefined;
  // videoInfo runs look like ["1.2M views", " • ", "2 years ago"].
  const infoRuns: string[] = (renderer.videoInfo?.runs ?? []).map((run: any) => run.text);
  const viewsText = infoRuns.find((t) => t.includes("view"));
  const publishedText = infoRuns.find((t) => t.includes("ago") || /^[A-Z][a-z]+ \d/.test(t));
  return {
    viewsText,
    publishedText,
    // setVideoId identifies this playlist ENTRY (like playlistItemId) — it's
    // what removal expects, and is duplicate-safe.
    setVideoId: renderer.setVideoId,
    videoId: renderer.videoId,
    position: renderer.index ? Number(text(renderer.index)) : undefined,
    title: text(renderer.title),
    channel: text(renderer.shortBylineText),
    duration: formatDuration(seconds),
    durationSeconds: seconds,
    status: renderer.isPlayable === false ? "unavailable" : "available",
    url: renderer.videoId ? `https://www.youtube.com/watch?v=${renderer.videoId}` : undefined,
  };
}

// The continuation token's nesting varies (sometimes directly under
// continuationEndpoint, sometimes wrapped in a commandExecutorCommand), so
// search for the first continuationCommand anywhere in the entry.
function findContinuationToken(node: any): string | undefined {
  if (node == null || typeof node !== "object") return undefined;
  if (typeof node.continuationCommand?.token === "string") {
    return node.continuationCommand.token;
  }
  for (const value of Object.values(node)) {
    const token = findContinuationToken(value);
    if (token) return token;
  }
  return undefined;
}

const FIRST_PAGE_PATH = [
  "contents",
  "twoColumnBrowseResultsRenderer",
  "tabs",
  "0",
  "tabRenderer",
  "content",
  "sectionListRenderer",
  "contents",
  "0",
  "itemSectionRenderer",
  "contents",
  "0",
  "playlistVideoListRenderer",
  "contents",
];

// ~100 items per page; pass continuationToken from the previous page for more.
// Works for any of the user's playlists, including Watch Later ("WL").
export async function getInnertubePlaylistPage(params: {
  playlistId: string;
  continuationToken?: string;
}) {
  let contents: any[];
  let totalItems: number | undefined;

  if (params.continuationToken) {
    const data = await innertube("browse", { continuation: params.continuationToken });
    contents =
      data?.onResponseReceivedActions?.[0]?.appendContinuationItemsAction?.continuationItems ?? [];
  } else {
    const data = await innertube("browse", { browseId: `VL${params.playlistId}` });
    const maybeContents = FIRST_PAGE_PATH.reduce(
      (node: any, key) => (node == null ? node : node[key]),
      data,
    );
    if (!Array.isArray(maybeContents)) {
      // An empty playlist has a messageRenderer where the video list would be.
      const itemSection = FIRST_PAGE_PATH.slice(0, -2).reduce(
        (node: any, key) => (node == null ? node : node[key]),
        data,
      );
      if (itemSection?.messageRenderer) {
        return {
          totalItems: 0,
          nextContinuationToken: undefined,
          items: [],
          message: text(itemSection.messageRenderer.text) ?? "This playlist is empty.",
        };
      }
      throw new Error(
        `Could not find playlist ${params.playlistId} items in the InnerTube response — ` +
          `YouTube may have changed their structure, or the cookies may be logged out. ` +
          `Diagnosis: ${diagnoseJsonPath(data, FIRST_PAGE_PATH)}`,
      );
    }
    contents = maybeContents;
    const headerCount =
      text(data?.header?.playlistHeaderRenderer?.numVideosText) ??
      text(
        data?.header?.pageHeaderRenderer?.content?.pageHeaderViewModel?.metadata
          ?.contentMetadataViewModel?.metadataRows?.[1]?.metadataParts?.[0]?.text,
      );
    const parsed = headerCount?.match(/[\d,]+/)?.[0];
    if (parsed) totalItems = Number(parsed.replaceAll(",", ""));
  }

  const items = contents
    .filter((entry) => entry.playlistVideoRenderer)
    .map((entry) => mapVideoRenderer(entry.playlistVideoRenderer));
  const continuationEntry = contents.find((entry) => entry.continuationItemRenderer);
  const nextContinuationToken = continuationEntry
    ? findContinuationToken(continuationEntry)
    : undefined;

  return { totalItems, nextContinuationToken, items };
}

// The identities (default account and channels) of the logged-in Google account.
// pageId is what YOUTUBE_MCP_PAGE_ID expects; the default identity has none.
export async function listChannels() {
  const data = await innertube("account/accounts_list", {});
  const channels: { name?: string; pageId?: string; selected: boolean }[] = [];
  const find = (node: any, key: string): any => {
    if (node == null || typeof node !== "object") return undefined;
    if (node[key] !== undefined) return node[key];
    for (const value of Object.values(node)) {
      const found = find(value, key);
      if (found !== undefined) return found;
    }
    return undefined;
  };
  (function walk(node: any): void {
    if (node == null || typeof node !== "object") return;
    if (node.accountItem) {
      const item = node.accountItem;
      channels.push({
        name: text(item.accountName),
        pageId: find(item.serviceEndpoint, "pageIdToken")?.pageId,
        selected: item.isSelected ?? false,
      });
      return;
    }
    for (const value of Object.values(node)) walk(value);
  })(data);
  if (channels.length === 0) {
    throw new Error("No identities found in the InnerTube response — YouTube may have changed it.");
  }
  return channels;
}

// List the user's own playlists (the youtube.com/feed/playlists page).
// The feed uses either classic renderers or the newer lockupViewModel, so
// collect both shapes wherever they appear in the tree.
export async function listMyPlaylists() {
  const data = await innertube("browse", { browseId: "FEplaylist_aggregation" });
  const playlists: { id: string; title?: string; videoCount?: number }[] = [];
  const seen = new Set<string>();

  (function walk(node: any): void {
    if (node == null || typeof node !== "object") return;
    if (Array.isArray(node)) {
      for (const child of node) walk(child);
      return;
    }
    const grid = node.gridPlaylistRenderer ?? node.playlistRenderer ?? node.compactPlaylistRenderer;
    if (grid?.playlistId && !seen.has(grid.playlistId)) {
      seen.add(grid.playlistId);
      playlists.push({
        id: grid.playlistId,
        title: text(grid.title),
        videoCount: Number(text(grid.videoCountText)?.match(/[\d,]+/)?.[0]?.replaceAll(",", "")),
      });
    }
    const lockup = node.lockupViewModel;
    if (
      lockup?.contentId &&
      lockup.contentType === "LOCKUP_CONTENT_TYPE_PLAYLIST" &&
      !seen.has(lockup.contentId)
    ) {
      seen.add(lockup.contentId);
      const overlayText = JSON.stringify(lockup.contentImage ?? {}).match(/(\d[\d,]*) videos?/);
      playlists.push({
        id: lockup.contentId,
        title: lockup.metadata?.lockupMetadataViewModel?.title?.content,
        videoCount: overlayText ? Number(overlayText[1].replaceAll(",", "")) : undefined,
      });
    }
    for (const value of Object.values(node)) walk(value);
  })(data);

  if (playlists.length === 0) {
    throw new Error(
      `No playlists found in the InnerTube response — YouTube may have changed their ` +
        `structure, or the cookies may be logged out.`,
    );
  }
  return {
    playlists: playlists.map((playlist) => ({
      ...playlist,
      url: `https://www.youtube.com/playlist?list=${playlist.id}`,
    })),
  };
}

export async function getWatchLater(params: { continuationToken?: string }) {
  return getInnertubePlaylistPage({ playlistId: "WL", ...params });
}

// Batch removal in a single edit_playlist call. No API quota cost.
export async function removeInnertubePlaylistItems(params: {
  playlistId: string;
  setVideoIds: string[];
}) {
  const data = await innertube("browse/edit_playlist", {
    playlistId: params.playlistId,
    actions: params.setVideoIds.map((setVideoId) => ({
      action: "ACTION_REMOVE_VIDEO",
      setVideoId,
    })),
  });
  if (data.status !== "STATUS_SUCCEEDED") {
    throw new Error(`Playlist removal did not succeed: ${JSON.stringify(data.status ?? data)}`);
  }
  return { status: "removed", removedCount: params.setVideoIds.length };
}

export async function removeWatchLaterItems(params: { setVideoIds: string[] }) {
  return removeInnertubePlaylistItems({ playlistId: "WL", setVideoIds: params.setVideoIds });
}

// Create a playlist via InnerTube (no API quota cost, unlike the official
// playlists.insert which costs 50 units).
export async function createInnertubePlaylist(params: {
  title: string;
  privacy?: "PRIVATE" | "UNLISTED" | "PUBLIC";
  videoIds?: string[];
}) {
  const data = await innertube("playlist/create", {
    title: params.title,
    privacyStatus: params.privacy ?? "PRIVATE",
    ...(params.videoIds?.length ? { videoIds: params.videoIds } : {}),
  });
  if (!data.playlistId) {
    throw new Error(`Playlist creation did not return a playlistId: ${JSON.stringify(data)}`);
  }
  return {
    playlistId: data.playlistId,
    title: params.title,
    url: `https://www.youtube.com/playlist?list=${data.playlistId}`,
  };
}

// Batch-add videos to a playlist in a single edit_playlist call. No quota cost.
export async function addVideosToInnertubePlaylist(params: {
  playlistId: string;
  videoIds: string[];
}) {
  const data = await innertube("browse/edit_playlist", {
    playlistId: params.playlistId,
    actions: params.videoIds.map((videoId) => ({
      action: "ACTION_ADD_VIDEO",
      addedVideoId: videoId,
    })),
  });
  if (data.status !== "STATUS_SUCCEEDED") {
    throw new Error(`Playlist add did not succeed: ${JSON.stringify(data.status ?? data)}`);
  }
  return { status: "added", addedCount: params.videoIds.length };
}

export async function updateInnertubePlaylist(params: {
  playlistId: string;
  title?: string;
  description?: string;
  privacy?: "PRIVATE" | "UNLISTED" | "PUBLIC";
}) {
  const actions: object[] = [];
  if (params.title !== undefined) {
    actions.push({ action: "ACTION_SET_PLAYLIST_NAME", playlistName: params.title });
  }
  if (params.description !== undefined) {
    actions.push({
      action: "ACTION_SET_PLAYLIST_DESCRIPTION",
      playlistDescription: params.description,
    });
  }
  if (params.privacy !== undefined) {
    actions.push({ action: "ACTION_SET_PLAYLIST_PRIVACY", playlistPrivacy: params.privacy });
  }
  if (actions.length === 0) {
    throw new Error("Nothing to update — pass title, description, and/or privacy.");
  }
  const data = await innertube("browse/edit_playlist", {
    playlistId: params.playlistId,
    actions,
  });
  if (data.status !== "STATUS_SUCCEEDED") {
    throw new Error(`Playlist update did not succeed: ${JSON.stringify(data.status ?? data)}`);
  }
  return { status: "updated", playlistId: params.playlistId };
}

export async function deleteInnertubePlaylist(params: { playlistId: string }) {
  await innertube("playlist/delete", { playlistId: params.playlistId });
  return { status: "deleted", playlistId: params.playlistId };
}
