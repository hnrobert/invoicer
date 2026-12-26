/**
 * Smoke test of the MCP browser sign-in (OAuth 2.1 authorization code + PKCE,
 * dynamic client registration) against a running site.
 *
 *   node --import tsx scripts/mcp/oauth-smoke.ts [baseUrl] [usernameOrEmail] [password]
 *
 * Plays the client: registers itself, opens the authorize URL in a real
 * browser, signs in, approves on the consent page, catches the redirect on a
 * local port, swaps the code for a token and uses it on /mcp. Then the
 * refusals. Nothing is left behind except one registered client and one
 * revoked token.
 *
 * Needs Playwright + the cached chromium (see the memory note on running
 * without Docker); PLAYWRIGHT_MODULES points at a node_modules that has it.
 */
import { createHash, randomBytes } from "node:crypto";
import { createServer } from "node:http";
import { createRequire } from "node:module";

const [
  BASE = "http://localhost:10753",
  USER = "mcpTester",
  PASS = "Mcpsmoke-Pass-2026",
] = process.argv.slice(2);
const ORIGIN = BASE.replace(/\/$/, "");
const CHROME = `${process.env.HOME}/Library/Caches/ms-playwright/chromium_headless_shell-1243/chrome-headless-shell-mac-arm64/chrome-headless-shell`;
const require_ = createRequire(
  process.env.PLAYWRIGHT_MODULES
    ? `${process.env.PLAYWRIGHT_MODULES}/`
    : import.meta.url,
);
const { chromium } = require_("playwright");

let failed = 0;
function check(ok: unknown, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failed++;
}
const b64 = (b: Buffer) => b.toString("base64url");
const form = (o: Record<string, string>) => new URLSearchParams(o).toString();

async function main(): Promise<void> {
  // ---------- discovery ----------
  const prm = await (
    await fetch(`${ORIGIN}/.well-known/oauth-protected-resource`)
  ).json();
  check(
    prm.resource === `${ORIGIN}/mcp` &&
      prm.authorization_servers?.[0] === ORIGIN,
    "protected-resource metadata names /mcp and this server",
  );
  const as = await (
    await fetch(`${ORIGIN}/.well-known/oauth-authorization-server`)
  ).json();
  check(
    as.issuer === ORIGIN &&
      as.authorization_endpoint === `${ORIGIN}/oauth/authorize` &&
      as.token_endpoint === `${ORIGIN}/oauth/token` &&
      as.registration_endpoint === `${ORIGIN}/oauth/register` &&
      as.code_challenge_methods_supported?.includes("S256"),
    "authorization-server metadata lists authorize / token / register",
  );

  // ---------- the 401 that starts it all ----------
  const init = await fetch(`${ORIGIN}/mcp`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      accept: "application/json, text/event-stream",
    },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      method: "initialize",
      params: {
        protocolVersion: "2025-06-18",
        capabilities: {},
        clientInfo: { name: "oauth-smoke", version: "0" },
      },
    }),
  });
  const sid = init.headers.get("mcp-session-id");
  await init.text();
  const rpc = (
    id: number,
    method: string,
    params: Record<string, unknown> = {},
  ) => JSON.stringify({ jsonrpc: "2.0", id, method, params });
  const post = (body: string, headers: Record<string, string> = {}) =>
    fetch(`${ORIGIN}/mcp`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        accept: "application/json, text/event-stream",
        "mcp-session-id": sid ?? "",
        ...headers,
      },
      body,
    });
  const anonymous = await post(rpc(2, "tools/list"));
  check(anonymous.status === 200, "tools/list works before signing in");
  const gated = await post(
    rpc(3, "tools/call", { name: "list_campaigns", arguments: {} }),
  );
  const challenge = gated.headers.get("www-authenticate") ?? "";
  check(
    gated.status === 401 &&
      /resource_metadata=".+\/\.well-known\/oauth-protected-resource"/.test(
        challenge,
      ),
    "a tool that needs a user: 401 with the metadata URL",
  );
  const who = await post(
    rpc(4, "tools/call", { name: "whoami", arguments: {} }),
  );
  check(who.status === 200, "whoami is still answered without signing in");
  const badToken = await post(
    rpc(5, "tools/call", { name: "list_campaigns", arguments: {} }),
    {
      authorization: "Bearer inv_notarealtoken",
    },
  );
  check(
    badToken.status === 401 &&
      /error="invalid_token"/.test(
        badToken.headers.get("www-authenticate") ?? "",
      ),
    "a rejected token: 401 with error=invalid_token",
  );

  // ---------- registration ----------
  const badReg = await fetch(`${ORIGIN}/oauth/register`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ redirect_uris: ["http://evil.example.com/cb"] }),
  });
  check(
    badReg.status === 400,
    "a plain-http redirect on another host is refused",
  );

  // a local listener stands in for the client's callback
  let callback = "";
  const listener = createServer((req, res) => {
    callback = req.url ?? "";
    res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
    res.end("<h1>Signed in — you can close this tab.</h1>");
  });
  await new Promise<void>((r) => listener.listen(0, "127.0.0.1", r));
  const port = (listener.address() as { port: number }).port;
  const redirectUri = `http://127.0.0.1:${port}/callback`;
  const reg = await (
    await fetch(`${ORIGIN}/oauth/register`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        client_name: "OAuth Smoke Client",
        redirect_uris: [redirectUri],
        grant_types: ["authorization_code"],
        response_types: ["code"],
        token_endpoint_auth_method: "none",
      }),
    })
  ).json();
  check(
    typeof reg.client_id === "string" &&
      reg.token_endpoint_auth_method === "none",
    "client registered (public, no secret)",
  );

  const verifier = b64(randomBytes(32));
  const challengeOf = (v: string) =>
    b64(createHash("sha256").update(v).digest());
  const authorizeUrl = (state: string, codeChallenge = challengeOf(verifier)) =>
    `${ORIGIN}/oauth/authorize?${form({ response_type: "code", client_id: reg.client_id, redirect_uri: redirectUri, code_challenge: codeChallenge, code_challenge_method: "S256", scope: "mcp", state, resource: `${ORIGIN}/mcp` })}`;
  const exchange = (code: string, v = verifier, cid: string = reg.client_id) =>
    fetch(`${ORIGIN}/oauth/token`, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: form({
        grant_type: "authorization_code",
        code,
        redirect_uri: redirectUri,
        client_id: cid,
        code_verifier: v,
        resource: `${ORIGIN}/mcp`,
      }),
    });

  // ---------- the browser: sign in, approve ----------
  const browser = await chromium.launch({ executablePath: CHROME });
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  const state = b64(randomBytes(8));
  await page.goto(authorizeUrl(state), { waitUntil: "domcontentloaded" });
  check(
    new URL(page.url()).pathname === "/login",
    "signed out: the authorize URL leads to the login page",
  );
  await page.waitForLoadState("networkidle");
  await page.locator("input").first().fill(USER);
  await page.locator("button[type=submit]").click();
  await page.locator("input[type=password]").first().waitFor();
  await page.locator("input[type=password]").first().fill(PASS);
  await page.locator("button[type=submit]").click();
  await page.waitForURL((u: URL) => u.pathname === "/oauth/consent", {
    timeout: 30000,
  });
  await page.waitForLoadState("networkidle");
  const consent = (await page.locator("body").innerText()).replace(/\s+/g, " ");
  check(
    /OAuth Smoke Client/.test(consent) && /代表你/.test(consent),
    `after signing in, the consent page names the client and what it may do`,
  );
  await page.getByRole("button", { name: "允许" }).click();
  await page.waitForURL((u: URL) => u.port === String(port), {
    timeout: 30000,
  });
  const cb = new URL(callback, ORIGIN);
  const code = cb.searchParams.get("code") ?? "";
  check(
    !!code && cb.searchParams.get("state") === state,
    "the browser is sent back with a code and the same state",
  );

  // ---------- the code for a token ----------
  const approve = async (state: string): Promise<string> => {
    callback = "";
    await page2.goto(authorizeUrl(state), { waitUntil: "domcontentloaded" });
    await page2.getByRole("button", { name: "允许" }).click();
    await page2.waitForURL((u: URL) => u.port === String(port), {
      timeout: 30000,
    });
    return new URL(callback, ORIGIN).searchParams.get("code") ?? "";
  };
  // same context as the signed-in page, so it carries the session
  const page2 = await ctx.newPage();
  const wrongVerifier = await exchange(code, b64(randomBytes(32)));
  check(
    (await wrongVerifier.json()).error === "invalid_grant",
    "a wrong PKCE verifier is refused",
  );
  const replay = await exchange(code);
  check(
    (await replay.json()).error === "invalid_grant",
    "and the code cannot be used a second time",
  );
  const other = await (
    await fetch(`${ORIGIN}/oauth/register`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        client_name: "Someone Else",
        redirect_uris: [redirectUri],
      }),
    })
  ).json();
  const code2 = await approve("s2");
  const otherClient = await exchange(code2, verifier, other.client_id);
  check(
    (await otherClient.json()).error === "invalid_grant",
    "another client's id cannot spend the code",
  );
  const code3 = await approve("s3");
  const tok = await (await exchange(code3)).json();
  check(
    typeof tok.access_token === "string" &&
      /^inv_/.test(tok.access_token) &&
      tok.token_type === "Bearer" &&
      tok.expires_in === 30 * 86_400,
    "the code swaps for a Bearer token that lasts 30 days",
  );

  // ---------- refusal ----------
  callback = "";
  await page2.goto(authorizeUrl("s4"), { waitUntil: "domcontentloaded" });
  await page2.getByRole("button", { name: "拒绝" }).click();
  await page2.waitForURL((u: URL) => u.port === String(port), {
    timeout: 30000,
  });
  const deniedCb = new URL(callback, ORIGIN);
  check(
    deniedCb.searchParams.get("error") === "access_denied" &&
      deniedCb.searchParams.get("state") === "s4",
    "refusing sends the client access_denied",
  );

  // an unregistered redirect is not redirected to at all
  callback = "";
  const forged = `${ORIGIN}/oauth/authorize?${form({ response_type: "code", client_id: reg.client_id, redirect_uri: `http://127.0.0.1:${port}/other`, code_challenge: challengeOf(verifier), code_challenge_method: "S256" })}`;
  await page2.goto(forged, { waitUntil: "domcontentloaded" });
  await page2.waitForLoadState("networkidle");
  check(
    callback === "" && /无效/.test(await page2.locator("body").innerText()),
    "an unregistered redirect URI shows an error and redirects nowhere",
  );
  await browser.close();
  listener.close();

  // ---------- the token on /mcp and on the API ----------
  const auth = { authorization: `Bearer ${tok.access_token}` };
  const me = await (await fetch(`${ORIGIN}/api/me`, { headers: auth })).json();
  check(me.user?.name != null, "/api/me knows the token");
  const { Client } = await import("@modelcontextprotocol/sdk/client/index.js");
  const { StreamableHTTPClientTransport } =
    await import("@modelcontextprotocol/sdk/client/streamableHttp.js");
  const transport = new StreamableHTTPClientTransport(
    new URL(`${ORIGIN}/mcp`),
    { requestInit: { headers: auth } },
  );
  const client = new Client({ name: "oauth smoke", version: "0" });
  await client.connect(transport);
  const whoami = (await client.callTool({ name: "whoami", arguments: {} })) as {
    structuredContent?: Record<string, unknown>;
  };
  check(
    whoami.structuredContent?.signedIn === true &&
      whoami.structuredContent.via === "token",
    "whoami on /mcp: signed in with the browser-issued token",
  );
  await transport.close();

  // ---------- revocation ----------
  const rev = await fetch(`${ORIGIN}/oauth/revoke`, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: form({ token: tok.access_token, client_id: reg.client_id }),
  });
  const after = await (
    await fetch(`${ORIGIN}/api/me`, { headers: auth })
  ).json();
  check(
    rev.status === 200 && after.user === null,
    "revoking the token ends it at once",
  );
}

main()
  .catch((e) => {
    failed++;
    console.error(e);
  })
  .finally(() => {
    console.log(
      failed ? `\n${failed} check(s) FAILED` : "\nall OAuth checks passed",
    );
    process.exit(failed ? 1 : 0);
  });
