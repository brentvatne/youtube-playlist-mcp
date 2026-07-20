#!/usr/bin/env bun
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import {
  addPlaylistItem,
  getPlaylistItems,
  listMyPlaylists,
  removePlaylistItems,
  updatePlaylist,
} from "./youtube";
import {
  addVideosToInnertubePlaylist,
  createInnertubePlaylist,
  getWatchLater,
  removeWatchLaterItems,
} from "./innertube";
import { log } from "./util";

const server = new McpServer({ name: "youtube", version: "0.1.0" });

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

server.registerTool(
  "youtube_list_playlists",
  {
    title: "List my YouTube playlists",
    description:
      "List the authenticated user's YouTube playlists with title, privacy, item count, and URL. " +
      "Returns up to 50 per page; pass pageToken to continue.",
    inputSchema: {
      pageToken: z.string().optional().describe("Page token from a previous call's nextPageToken"),
    },
  },
  async (params) => runTool(() => listMyPlaylists(params)),
);

server.registerTool(
  "youtube_get_playlist_items",
  {
    title: "Get playlist items",
    description:
      "Get one page (50 items) of videos in a playlist, enriched with duration, view count, and " +
      "availability status — deleted/private/unavailable videos are flagged, which is useful for " +
      "cleanup. Duplicates can be found by comparing videoId across pages. Each item includes a " +
      "playlistItemId, which is what youtube_remove_playlist_items expects. Pass pageToken to " +
      "fetch subsequent pages until nextPageToken is absent.",
    inputSchema: {
      playlistId: z.string().describe("Playlist ID (from youtube_list_playlists)"),
      pageToken: z.string().optional().describe("Page token from a previous call's nextPageToken"),
    },
  },
  async (params) => runTool(() => getPlaylistItems(params)),
);

server.registerTool(
  "youtube_remove_playlist_items",
  {
    title: "Remove videos from a playlist",
    description:
      "Remove entries from a playlist by playlistItemId (NOT videoId — get playlistItemIds from " +
      "youtube_get_playlist_items). This is destructive and cannot be undone; confirm with the " +
      "user before removing. Note: each removal costs 50 YouTube API quota units out of a 10,000 " +
      "daily default, so bulk cleanups are limited to roughly 190 removals per day.",
    inputSchema: {
      playlistItemIds: z
        .array(z.string())
        .min(1)
        .describe("playlistItemIds of the entries to remove"),
    },
  },
  async (params) => runTool(() => removePlaylistItems(params)),
);

server.registerTool(
  "youtube_add_playlist_item",
  {
    title: "Add a video to a playlist",
    description:
      "Add a video to one of the user's playlists, optionally at a specific position. Useful for " +
      "moving videos between playlists during cleanup (add to the destination, then remove from " +
      "the source). Costs 50 quota units.",
    inputSchema: {
      playlistId: z.string().describe("Destination playlist ID"),
      videoId: z.string().describe("Video ID to add"),
      position: z.number().int().min(0).optional().describe("0-based position (default: end)"),
    },
  },
  async (params) => runTool(() => addPlaylistItem(params)),
);

server.registerTool(
  "youtube_update_playlist",
  {
    title: "Update playlist metadata",
    description:
      "Update a playlist's title, description, and/or privacy. Omitted fields keep their current values.",
    inputSchema: {
      playlistId: z.string().describe("Playlist ID to update"),
      title: z.string().optional().describe("New title"),
      description: z.string().optional().describe("New description"),
      privacyStatus: z.enum(["public", "unlisted", "private"]).optional().describe("New privacy"),
    },
  },
  async (params) => runTool(() => updatePlaylist(params)),
);

server.registerTool(
  "youtube_get_watch_later",
  {
    title: "Get Watch Later videos",
    description:
      "List the user's Watch Later playlist (~100 items per page; pass continuationToken to " +
      "continue). Watch Later is unreachable via the official API, so this uses YouTube's " +
      "internal API with browser cookies — if it errors about cookies, tell the user to run " +
      "`bun run cookies` in the youtube-mcp directory. Each item has a setVideoId, which is " +
      "what youtube_remove_watch_later_items expects.",
    inputSchema: {
      continuationToken: z
        .string()
        .optional()
        .describe("Continuation token from a previous call's nextContinuationToken"),
    },
  },
  async (params) => runTool(() => getWatchLater(params)),
);

server.registerTool(
  "youtube_remove_watch_later_items",
  {
    title: "Remove videos from Watch Later",
    description:
      "Remove entries from Watch Later by setVideoId (NOT videoId — get setVideoIds from " +
      "youtube_get_watch_later). This is destructive and cannot be undone; confirm with the " +
      "user before removing. Removals are batched in one request and do not consume API quota.",
    inputSchema: {
      setVideoIds: z
        .array(z.string())
        .min(1)
        .describe("setVideoIds of the Watch Later entries to remove"),
    },
  },
  async (params) => runTool(() => removeWatchLaterItems(params)),
);

server.registerTool(
  "youtube_create_playlist",
  {
    title: "Create a playlist",
    description:
      "Create a new playlist (private by default), optionally seeded with videos. Uses browser " +
      "cookies (like the Watch Later tools) so it consumes no API quota.",
    inputSchema: {
      title: z.string().describe("Playlist title"),
      privacy: z.enum(["PRIVATE", "UNLISTED", "PUBLIC"]).optional().describe("Default PRIVATE"),
      videoIds: z.array(z.string()).optional().describe("Videos to add on creation"),
    },
  },
  async (params) => runTool(() => createInnertubePlaylist(params)),
);

server.registerTool(
  "youtube_add_playlist_items_bulk",
  {
    title: "Bulk-add videos to a playlist",
    description:
      "Add many videos to one of the user's playlists in a single batched request. Uses browser " +
      "cookies, so unlike youtube_add_playlist_item it consumes no API quota — prefer this for " +
      "moving more than a handful of videos. Keep batches to ~50 videoIds per call.",
    inputSchema: {
      playlistId: z.string().describe("Destination playlist ID"),
      videoIds: z.array(z.string()).min(1).describe("Video IDs to add"),
    },
  },
  async (params) => runTool(() => addVideosToInnertubePlaylist(params)),
);

const transport = new StdioServerTransport();
await server.connect(transport);
log("info", "YouTube MCP server running on stdio");
