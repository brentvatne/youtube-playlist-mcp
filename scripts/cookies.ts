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

const result = exportCookies(process.argv[2] ?? "chrome");
console.log(`Saved ${result.savedCount} youtube.com cookies from ${result.source} to ${result.path}`);
for (const warning of result.warnings) console.error(`Warning: ${warning}`);
