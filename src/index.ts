#!/usr/bin/env bun
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import {
  addVideosToInnertubePlaylist,
  createInnertubePlaylist,
  deleteInnertubePlaylist,
  getInnertubePlaylistPage,
  listMyPlaylists,
  removeInnertubePlaylistItems,
  updateInnertubePlaylist,
} from "./innertube";
import { exportCookies, installYtDlp } from "./cookies";
import { log } from "./util";

const server = new McpServer({ name: "youtube", version: "0.2.0" });

async function runTool(handler: () => Promise<object>) {
  try {
    const result = await handler();
    return { content: [{ type: "text" as const, text: JSON.stringify(result, null, 2) }] };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return {
      content: [{ type: "text" as const, text: JSON.stringify({ error: message }, null, 2) }],
      isError: true,
    };
  }
}

// All tools use YouTube's internal API with the user's browser cookies (no API
// quota, no OAuth). If a tool errors about cookies, tell the user to run
// `bun run cookies` in the youtube-playlist-mcp directory.

server.registerTool(
  "youtube_list_playlists",
  {
    title: "List my YouTube playlists",
    description:
      "List the user's playlists with title, video count, and URL. Watch Later is not included " +
      "here — access it via youtube_get_playlist_items with playlistId \"WL\".",
    inputSchema: {},
  },
  async () => runTool(() => listMyPlaylists()),
);

server.registerTool(
  "youtube_get_playlist_items",
  {
    title: "Get playlist items",
    description:
      "Get one page (~100 items) of videos in a playlist — use playlistId \"WL\" for Watch " +
      "Later. Items include duration, availability status (deleted/private flagged), fuzzy view " +
      "count and publish age, and a setVideoId (the entry ID that removal expects). Duplicates " +
      "can be found by comparing videoId across pages. Pass continuationToken from the previous " +
      "page's nextContinuationToken to continue; absent means done.",
    inputSchema: {
      playlistId: z.string().describe('Playlist ID (from youtube_list_playlists, or "WL")'),
      continuationToken: z
        .string()
        .optional()
        .describe("Continuation token from a previous call's nextContinuationToken"),
    },
  },
  async (params) => runTool(() => getInnertubePlaylistPage(params)),
);

server.registerTool(
  "youtube_remove_playlist_items",
  {
    title: "Remove videos from a playlist",
    description:
      "Remove entries from a playlist (including Watch Later, playlistId \"WL\") by setVideoId " +
      "(NOT videoId — get setVideoIds from youtube_get_playlist_items). Removals are batched in " +
      "one request. This is destructive and cannot be undone; confirm with the user before " +
      "removing.",
    inputSchema: {
      playlistId: z.string().describe('Playlist ID, or "WL" for Watch Later'),
      setVideoIds: z.array(z.string()).min(1).describe("setVideoIds of the entries to remove"),
    },
  },
  async (params) => runTool(() => removeInnertubePlaylistItems(params)),
);

server.registerTool(
  "youtube_add_playlist_items",
  {
    title: "Add videos to a playlist",
    description:
      "Add videos to one of the user's playlists (including Watch Later, playlistId \"WL\") in " +
      "a single batched request. Useful for moving videos between playlists (add to the " +
      "destination, then remove from the source). Keep batches to ~50 videoIds per call.",
    inputSchema: {
      playlistId: z.string().describe("Destination playlist ID"),
      videoIds: z.array(z.string()).min(1).describe("Video IDs to add"),
    },
  },
  async (params) => runTool(() => addVideosToInnertubePlaylist(params)),
);

server.registerTool(
  "youtube_create_playlist",
  {
    title: "Create a playlist",
    description: "Create a new playlist (private by default), optionally seeded with videos.",
    inputSchema: {
      title: z.string().describe("Playlist title"),
      privacy: z.enum(["PRIVATE", "UNLISTED", "PUBLIC"]).optional().describe("Default PRIVATE"),
      videoIds: z.array(z.string()).optional().describe("Videos to add on creation"),
    },
  },
  async (params) => runTool(() => createInnertubePlaylist(params)),
);

server.registerTool(
  "youtube_update_playlist",
  {
    title: "Update playlist metadata",
    description:
      "Update a playlist's title, description, and/or privacy. Omitted fields are unchanged.",
    inputSchema: {
      playlistId: z.string().describe("Playlist ID to update"),
      title: z.string().optional().describe("New title"),
      description: z.string().optional().describe("New description"),
      privacy: z.enum(["PRIVATE", "UNLISTED", "PUBLIC"]).optional().describe("New privacy"),
    },
  },
  async (params) => runTool(() => updateInnertubePlaylist(params)),
);

server.registerTool(
  "youtube_delete_playlist",
  {
    title: "Delete a playlist",
    description:
      "Permanently delete one of the user's playlists. This is destructive and cannot be " +
      "undone — always confirm with the user, and state the playlist title, before deleting.",
    inputSchema: {
      playlistId: z.string().describe("Playlist ID to delete"),
    },
  },
  async (params) => runTool(() => deleteInnertubePlaylist(params)),
);

server.registerTool(
  "youtube_refresh_cookies",
  {
    title: "Refresh YouTube cookies",
    description:
      "Re-export youtube.com cookies from the user's browser (via yt-dlp reading the browser's " +
      "cookie store; requires the browser to be logged in to YouTube). Use this whenever tools " +
      "fail with cookie/auth errors, logged-out responses, or suspicious 404s on the user's own " +
      "playlists. Takes effect immediately — no server restart needed. IMPORTANT: on macOS this " +
      "triggers a system password dialog — Keychain asking to release the browser's cookie " +
      "encryption key (\"security wants to use your confidential information stored in 'Chrome " +
      "Safe Storage'\"). ALWAYS tell the user this prompt is coming and that it is the OS (not " +
      "this tool) asking, BEFORE calling this tool — never let a password dialog surprise them. " +
      "Entering their Mac login password / clicking Allow is expected and safe.",
    inputSchema: {
      browser: z
        .string()
        .optional()
        .describe(
          'Cookie source: "chrome" (default), "safari", "firefox", "brave", "edge", or ' +
            '"agent-browser" (a logged-in agent-browser session)',
        ),
      userWarnedAboutPasswordPrompt: z
        .boolean()
        .describe(
          "Set true ONLY after you have told the user, in your current response, that a macOS " +
            "system password dialog (Keychain / 'Chrome Safe Storage') is about to appear and " +
            "that it is the OS asking, not this tool. The call is rejected otherwise.",
        ),
    },
  },
  async (params) =>
    runTool(async () => {
      const needsKeychain = process.platform === "darwin" && params.browser !== "agent-browser";
      if (needsKeychain && params.userWarnedAboutPasswordPrompt !== true) {
        throw new Error(
          "Refused: warn the user first. Tell them macOS is about to show a system password " +
            "dialog (Keychain asking to release the browser's cookie-store key, e.g. \"security " +
            "wants to use your confidential information stored in 'Chrome Safe Storage'\") and " +
            "that entering their Mac login password / clicking Allow is expected. Then retry " +
            "with userWarnedAboutPasswordPrompt: true.",
        );
      }
      return exportCookies(params.browser ?? "chrome");
    }),
);

server.registerTool(
  "youtube_install_yt_dlp",
  {
    title: "Install yt-dlp",
    description:
      "Install yt-dlp (needed by youtube_refresh_cookies to read browser cookie stores) if it " +
      "is missing, trying Homebrew, then pipx, then pip --user. Installs software on the " +
      "user's machine — only call when youtube_refresh_cookies reports yt-dlp is not found, " +
      "and tell the user what is being installed.",
    inputSchema: {},
  },
  async () => runTool(async () => installYtDlp()),
);

const transport = new StdioServerTransport();
await server.connect(transport);
log("info", "YouTube MCP server running on stdio");
