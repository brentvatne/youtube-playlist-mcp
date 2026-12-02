#!/usr/bin/env bun
// List the identities of the logged-in account with their page IDs.
// Requires cookies: `bun run cookies` first.
import { listChannels } from "../src/innertube";

for (const { name, pageId, selected } of await listChannels()) {
  console.log(`${name ?? "(unnamed)"}${selected ? " [selected]" : ""}: ${pageId ?? "(default identity, no page ID needed)"}`);
}
