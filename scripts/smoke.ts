#!/usr/bin/env bun
// Read-only smoke test against the real YouTube InnerTube API.
// Requires cookies: `bun run cookies` first.
import { getInnertubePlaylistPage, getWatchLater, listMyPlaylists } from "../src/innertube";

const { playlists } = await listMyPlaylists();
console.log(`Found ${playlists.length} playlists:`);
for (const playlist of playlists.slice(0, 15)) {
  console.log(`  ${playlist.title} (${playlist.videoCount ?? "?"} videos) ${playlist.id}`);
}

const first = playlists.find((p) => (p.videoCount ?? 0) > 0) ?? playlists[0];
if (first) {
  console.log(`\nFirst page of "${first.title}":`);
  const { items, nextContinuationToken } = await getInnertubePlaylistPage({ playlistId: first.id });
  for (const item of items.slice(0, 5)) {
    console.log(`  #${item.position} [${item.status}] ${item.title} (${item.duration ?? "?"})`);
  }
  console.log(`  ... continuation: ${nextContinuationToken ? "yes" : "none"}`);
}

const wl = await getWatchLater({});
console.log(
  `\nWatch Later: ${wl.totalItems ?? wl.items.length} items` +
    ((wl as { message?: string }).message ? ` (${(wl as { message?: string }).message})` : ""),
);

console.log("\nSmoke test passed.");
