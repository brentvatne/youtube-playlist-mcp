#!/usr/bin/env bun
// One-time OAuth flow: opens a browser for Google consent, catches the
// redirect on a loopback server, and saves the refresh token to disk.
import { exchangeCode, loadClientCredentials, saveToken, SCOPE, TOKEN_PATH } from "../src/auth";

const { clientId } = loadClientCredentials();

let resolveCode: (code: string) => void;
let rejectCode: (error: Error) => void;
const codePromise = new Promise<string>((resolve, reject) => {
  resolveCode = resolve;
  rejectCode = reject;
});

const server = Bun.serve({
  port: 0,
  hostname: "127.0.0.1",
  fetch(req) {
    const url = new URL(req.url);
    const code = url.searchParams.get("code");
    const error = url.searchParams.get("error");
    if (error) {
      rejectCode(new Error(`Authorization failed: ${error}`));
      return new Response("Authorization failed. You can close this tab.", { status: 400 });
    }
    if (!code) return new Response("Waiting for authorization...", { status: 404 });
    resolveCode(code);
    return new Response("Authorized! You can close this tab and return to the terminal.");
  },
});

const redirectUri = `http://127.0.0.1:${server.port}`;
const authUrl = new URL("https://accounts.google.com/o/oauth2/v2/auth");
authUrl.searchParams.set("client_id", clientId);
authUrl.searchParams.set("redirect_uri", redirectUri);
authUrl.searchParams.set("response_type", "code");
authUrl.searchParams.set("scope", SCOPE);
authUrl.searchParams.set("access_type", "offline");
authUrl.searchParams.set("prompt", "consent"); // ensures a refresh token is issued

console.log("Opening browser for Google authorization...");
console.log(`If it doesn't open, visit:\n\n  ${authUrl}\n`);
if (process.platform === "darwin") {
  Bun.spawn(["open", authUrl.toString()]);
}

const code = await codePromise;
const token = await exchangeCode(code, redirectUri);
saveToken(token);
server.stop();
console.log(`Saved token to ${TOKEN_PATH}. You're all set — the MCP server can now be used.`);
process.exit(0);
