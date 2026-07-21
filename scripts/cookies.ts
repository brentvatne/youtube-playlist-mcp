#!/usr/bin/env bun
// Export youtube.com cookies to ~/.config/youtube-playlist-mcp/cookies.txt.
//
//   bun run cookies                    # from Chrome via yt-dlp (default)
//   bun run cookies safari|firefox|... # any browser yt-dlp supports
//   bun run cookies agent-browser      # from an agent-browser session you logged into
//
// The yt-dlp path reads your existing browser session (macOS will prompt once for
// Keychain access to decrypt Chrome's cookie store). Also available as the
// youtube_refresh_cookies MCP tool.
import { exportCookies } from "../src/cookies";

const source = process.argv[2] ?? "chrome";
if (process.platform === "darwin" && source !== "agent-browser") {
  console.error(
    `Heads-up: macOS may now show a system password prompt — Keychain asking to release\n` +
      `${source}'s cookie-store encryption key (e.g. "security wants to use your confidential\n` +
      `information stored in 'Chrome Safe Storage'"). That's yt-dlp decrypting your browser's\n` +
      `cookies; enter your Mac login password or click Allow.\n`,
  );
}
const result = exportCookies(source);
console.log(`Saved ${result.savedCount} youtube.com cookies from ${result.source} to ${result.path}`);
for (const warning of result.warnings) console.error(`Warning: ${warning}`);
