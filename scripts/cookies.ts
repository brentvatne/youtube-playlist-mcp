#!/usr/bin/env bun
// Export youtube.com cookies to ~/.config/youtube-mcp/cookies.txt (Netscape format).
//
//   bun run cookies                    # from Chrome via yt-dlp (default)
//   bun run cookies safari|firefox|... # any browser yt-dlp supports
//   bun run cookies agent-browser      # from an agent-browser session you logged into
//
// The yt-dlp path reads your existing browser session (macOS will prompt once for
// Keychain access to decrypt Chrome's cookie store). The agent-browser path is for
// when your YouTube login lives in an agent-browser profile instead.
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { CONFIG_DIR } from "../src/auth";
import { COOKIES_PATH } from "../src/innertube";

const source = process.argv[2] ?? "chrome";
mkdirSync(CONFIG_DIR, { recursive: true });

function filterToYouTube(netscape: string): string[] {
  return netscape
    .split("\n")
    .filter((line) => line.split("\t")[0]?.includes("youtube.com"));
}

function save(lines: string[]): void {
  if (lines.length === 0) {
    console.error("No youtube.com cookies found — are you logged in to YouTube in that browser?");
    process.exit(1);
  }
  const content = `# Netscape HTTP Cookie File\n${lines.join("\n")}\n`;
  writeFileSync(COOKIES_PATH, content, { mode: 0o600 });
  console.log(`Saved ${lines.length} youtube.com cookies to ${COOKIES_PATH}`);
  if (!lines.some((line) => line.split("\t")[5] === "SAPISID")) {
    console.error("Warning: SAPISID cookie is missing — the export may not be from a logged-in session.");
  }
}

if (source === "agent-browser") {
  // agent-browser's cookie output is Playwright-shaped JSON:
  // [{name, value, domain, path, expires, httpOnly, secure, ...}]
  console.log("Reading cookies from the current agent-browser session...");
  console.log("(If you haven't yet: `agent-browser open https://www.youtube.com`, log in, then re-run this.)");
  const proc = Bun.spawnSync(["agent-browser", "cookies", "get", "--json"]);
  const stdout = proc.stdout.toString();
  if (proc.exitCode !== 0) {
    console.error(`agent-browser failed: ${proc.stderr.toString() || stdout}`);
    process.exit(1);
  }
  const jsonStart = stdout.indexOf("[");
  const cookies: any[] = JSON.parse(stdout.slice(jsonStart));
  const lines = cookies
    .filter((cookie) => cookie.domain?.includes("youtube.com"))
    .map((cookie) =>
      [
        cookie.domain,
        cookie.domain.startsWith(".") ? "TRUE" : "FALSE",
        cookie.path ?? "/",
        cookie.secure ? "TRUE" : "FALSE",
        Math.floor(cookie.expires > 0 ? cookie.expires : 2147483647),
        cookie.name,
        cookie.value,
      ].join("\t"),
    );
  save(lines);
} else {
  const tempPath = join(CONFIG_DIR, "cookies-all.tmp.txt");
  console.log(`Exporting cookies from ${source} via yt-dlp (a Keychain prompt may appear)...`);
  const proc = Bun.spawnSync(
    [
      "yt-dlp",
      "--cookies-from-browser",
      source,
      "--cookies",
      tempPath,
      "--skip-download",
      "--no-warnings",
      "--playlist-items",
      "0",
      "https://www.youtube.com/feed/library",
    ],
    { stdout: "ignore", stderr: "pipe" },
  );
  try {
    const lines = filterToYouTube(readFileSync(tempPath, "utf8"));
    save(lines);
  } catch {
    console.error(`yt-dlp did not produce a cookie file. Its output was:`);
    console.error(proc.stderr.toString());
    console.error(`\nIs yt-dlp installed (\`brew install yt-dlp\`) and ${source} a browser you use?`);
    process.exit(1);
  } finally {
    rmSync(tempPath, { force: true });
  }
}
