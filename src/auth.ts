import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

export const CONFIG_DIR =
  process.env.YOUTUBE_MCP_CONFIG_DIR ?? join(homedir(), ".config", "youtube-mcp");
export const CLIENT_PATH = join(CONFIG_DIR, "oauth-client.json");
export const TOKEN_PATH = join(CONFIG_DIR, "token.json");

// force-ssl covers everything we need: list own playlists, insert/delete playlist items.
export const SCOPE = "https://www.googleapis.com/auth/youtube.force-ssl";

export interface ClientCredentials {
  clientId: string;
  clientSecret: string;
}

export interface StoredToken {
  access_token: string;
  refresh_token: string;
  expires_at: number; // epoch ms
}

export function loadClientCredentials(): ClientCredentials {
  if (process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET) {
    return {
      clientId: process.env.GOOGLE_CLIENT_ID,
      clientSecret: process.env.GOOGLE_CLIENT_SECRET,
    };
  }
  if (existsSync(CLIENT_PATH)) {
    const raw = JSON.parse(readFileSync(CLIENT_PATH, "utf8"));
    // Accept both the raw JSON downloaded from Google Cloud ({"installed": {...}})
    // and a plain {client_id, client_secret} object.
    const client = raw.installed ?? raw.web ?? raw;
    if (client.client_id && client.client_secret) {
      return { clientId: client.client_id, clientSecret: client.client_secret };
    }
  }
  throw new Error(
    `No OAuth client credentials found. Set GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET, ` +
      `or save the OAuth client JSON downloaded from Google Cloud to ${CLIENT_PATH}. ` +
      `See the README for setup steps.`,
  );
}

export function saveToken(token: StoredToken): void {
  mkdirSync(CONFIG_DIR, { recursive: true });
  writeFileSync(TOKEN_PATH, JSON.stringify(token, null, 2), { mode: 0o600 });
}

function loadToken(): StoredToken {
  if (!existsSync(TOKEN_PATH)) {
    throw new Error(
      `Not authenticated with YouTube. Run \`bun run auth\` in the youtube-mcp directory first.`,
    );
  }
  return JSON.parse(readFileSync(TOKEN_PATH, "utf8"));
}

export async function exchangeCode(code: string, redirectUri: string): Promise<StoredToken> {
  const { clientId, clientSecret } = loadClientCredentials();
  const res = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      code,
      client_id: clientId,
      client_secret: clientSecret,
      redirect_uri: redirectUri,
      grant_type: "authorization_code",
    }),
  });
  const data: any = await res.json();
  if (!res.ok) {
    throw new Error(`Code exchange failed (${res.status}): ${JSON.stringify(data)}`);
  }
  if (!data.refresh_token) {
    throw new Error(
      "Google did not return a refresh token. Re-run auth; if it persists, revoke the app at " +
        "https://myaccount.google.com/permissions and try again.",
    );
  }
  return {
    access_token: data.access_token,
    refresh_token: data.refresh_token,
    expires_at: Date.now() + data.expires_in * 1000,
  };
}

let cachedToken: StoredToken | null = null;

export async function getAccessToken(): Promise<string> {
  if (!cachedToken) cachedToken = loadToken();
  if (Date.now() < cachedToken.expires_at - 60_000) {
    return cachedToken.access_token;
  }
  const { clientId, clientSecret } = loadClientCredentials();
  const res = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: clientId,
      client_secret: clientSecret,
      refresh_token: cachedToken.refresh_token,
      grant_type: "refresh_token",
    }),
  });
  const data: any = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(
      `Token refresh failed (${res.status}): ${JSON.stringify(data)}. ` +
        `Re-run \`bun run auth\` to re-authenticate.`,
    );
  }
  cachedToken = {
    ...cachedToken,
    access_token: data.access_token,
    expires_at: Date.now() + data.expires_in * 1000,
  };
  saveToken(cachedToken);
  return cachedToken.access_token;
}
