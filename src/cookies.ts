// Cookie acquisition: export youtube.com cookies from a browser into
// COOKIES_PATH, and install yt-dlp (which does the actual browser-store
// decryption) when it's missing. Shared by scripts/cookies.ts and the
// youtube_refresh_cookies / youtube_install_yt_dlp MCP tools.
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { CONFIG_DIR, COOKIES_PATH } from "./innertube";

export interface CookieExportResult {
  savedCount: number;
  path: string;
  source: string;
  warnings: string[];
}

// MCP servers are often launched with a minimal PATH, so check the usual
// install locations too.
export function findYtDlp(): string | null {
  const fromPath = Bun.which("yt-dlp");
  if (fromPath) return fromPath;
  for (const candidate of [
    "/opt/homebrew/bin/yt-dlp",
    "/usr/local/bin/yt-dlp",
    join(homedir(), ".local", "bin", "yt-dlp"),
  ]) {
    if (existsSync(candidate)) return candidate;
  }
  return null;
}

function saveCookieLines(lines: string[], source: string): CookieExportResult {
  if (lines.length === 0) {
    throw new Error(
      `No youtube.com cookies found in ${source} — is that browser logged in to YouTube?`,
    );
  }
  mkdirSync(CONFIG_DIR, { recursive: true });
  writeFileSync(COOKIES_PATH, `# Netscape HTTP Cookie File\n${lines.join("\n")}\n`, {
    mode: 0o600,
  });
  const warnings: string[] = [];
  if (!lines.some((line) => line.split("\t")[5] === "SAPISID")) {
    warnings.push(
      "SAPISID cookie is missing — the session may be logged out, or the browser was caught " +
        "mid-rotation. Try again in a moment.",
    );
  }
  return { savedCount: lines.length, path: COOKIES_PATH, source, warnings };
}

function exportViaYtDlp(browser: string): CookieExportResult {
  const ytDlp = findYtDlp();
  if (!ytDlp) {
    throw new Error(
      "yt-dlp not found. Use the youtube_install_yt_dlp tool (or `brew install yt-dlp`), " +
        "then retry.",
    );
  }
  mkdirSync(CONFIG_DIR, { recursive: true });
  const tempPath = join(CONFIG_DIR, "cookies-all.tmp.txt");
  const proc = Bun.spawnSync(
    [
      ytDlp,
      "--cookies-from-browser",
      browser,
      "--cookies",
      tempPath,
      "--skip-download",
      "--no-warnings",
      "--playlist-items",
      "0",
      "https://www.youtube.com/feed/library",
    ],
    { stdout: "ignore", stderr: "pipe", timeout: 120_000 },
  );
  try {
    const lines = readFileSync(tempPath, "utf8")
      .split("\n")
      .filter((line) => line.split("\t")[0]?.includes("youtube.com"));
    return saveCookieLines(lines, browser);
  } catch {
    throw new Error(
      `yt-dlp did not produce a cookie file from ${browser}. Its output was:\n` +
        `${proc.stderr.toString().trim().split("\n").slice(-4).join("\n")}`,
    );
  } finally {
    rmSync(tempPath, { force: true });
  }
}

// agent-browser's cookie output is Playwright-shaped JSON:
// [{name, value, domain, path, expires, httpOnly, secure, ...}]
function exportViaAgentBrowser(): CookieExportResult {
  const proc = Bun.spawnSync(["agent-browser", "cookies", "get", "--json"], { timeout: 60_000 });
  const stdout = proc.stdout.toString();
  if (proc.exitCode !== 0) {
    throw new Error(
      `agent-browser failed (log in first: \`agent-browser open https://www.youtube.com\`): ` +
        `${proc.stderr.toString() || stdout}`,
    );
  }
  const cookies: any[] = JSON.parse(stdout.slice(stdout.indexOf("[")));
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
  return saveCookieLines(lines, "agent-browser");
}

export function exportCookies(source = "chrome"): CookieExportResult {
  return source === "agent-browser" ? exportViaAgentBrowser() : exportViaYtDlp(source);
}

export function installYtDlp(): { path: string; via: string } {
  const existing = findYtDlp();
  if (existing) return { path: existing, via: "already installed" };

  const attempts: string[] = [];
  const installers: [string, string[]][] = [];
  const brew = Bun.which("brew") ?? (existsSync("/opt/homebrew/bin/brew") ? "/opt/homebrew/bin/brew" : null);
  if (brew) installers.push(["homebrew", [brew, "install", "yt-dlp"]]);
  const pipx = Bun.which("pipx");
  if (pipx) installers.push(["pipx", [pipx, "install", "yt-dlp"]]);
  const python3 = Bun.which("python3");
  if (python3) installers.push(["pip --user", [python3, "-m", "pip", "install", "--user", "yt-dlp"]]);

  for (const [via, command] of installers) {
    const proc = Bun.spawnSync(command, { stdout: "pipe", stderr: "pipe", timeout: 300_000 });
    const found = findYtDlp();
    if (proc.exitCode === 0 && found) return { path: found, via };
    attempts.push(`${via}: ${proc.stderr.toString().trim().split("\n").slice(-2).join(" ")}`);
  }
  throw new Error(
    `Could not install yt-dlp automatically${attempts.length ? ` (tried ${attempts.join("; ")})` : " (no installer found)"}. ` +
      `Install it manually: https://github.com/yt-dlp/yt-dlp/wiki/Installation`,
  );
}
