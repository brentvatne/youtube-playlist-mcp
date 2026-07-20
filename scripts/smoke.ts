#!/usr/bin/env bun
// Read-only smoke test against the real YouTube API. Requires prior `bun run auth`;
// the Watch Later section runs only if cookies have been exported (`bun run cookies`).
import { existsSync } from "node:fs";
import { COOKIES_PATH, getWatchLater } from "../src/innertube";
import { getPlaylistItems, listMyPlaylists } from "../src/youtube";

const { playlists, totalPlaylists } = await listMyPlaylists({});
console.log(`Found ${totalPlaylists} playlists:`);
for (const playlist of playlists) {
  console.log(`  [${playlist.privacy}] ${playlist.title} (${playlist.itemCount} items) ${playlist.id}`);
}

const first = playlists.find((p: any) => p.itemCount > 0);
if (first) {
  console.log(`\nFirst page of "${first.title}":`);
  const { items, totalItems, nextPageToken } = await getPlaylistItems({ playlistId: first.id });
  for (const item of items.slice(0, 10)) {
    console.log(`  #${item.position} [${item.status}] ${item.title} (${item.duration ?? "?"}) ${item.videoId}`);
  }
  console.log(`  ... ${totalItems} total items, nextPageToken: ${nextPageToken ?? "none"}`);
} else {
  console.log("No non-empty playlists to fetch items from.");
}

if (existsSync(COOKIES_PATH)) {
  console.log("\nWatch Later (via InnerTube):");
  const { items, totalItems, nextContinuationToken } = await getWatchLater({});
  for (const item of items.slice(0, 10)) {
    console.log(`  #${item.position} [${item.status}] ${item.title} (${item.duration ?? "?"}) ${item.videoId}`);
  }
  console.log(
    `  ... ${totalItems ?? "?"} total items, continuation: ${nextContinuationToken ? "yes" : "none"}`,
  );
} else {
  console.log(`\nSkipping Watch Later: no cookies at ${COOKIES_PATH} (run \`bun run cookies\`).`);
}

console.log("\nSmoke test passed.");
