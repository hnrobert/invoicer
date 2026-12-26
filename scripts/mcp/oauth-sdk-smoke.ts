/**
 * The MCP browser sign-in as a real client does it — through the official
 * SDK's own `auth()`: discovery, dynamic registration, the authorize URL,
 * PKCE, the local callback server, the token exchange. Only the browser step
 * is scripted (Playwright signs in and clicks 允许); an MCP client such as
 * Claude Code opens the system browser on the same URL.
 *
 *   PLAYWRIGHT_MODULES=… node --import tsx scripts/mcp/oauth-sdk-smoke.ts [baseUrl] [user] [pass]
 */
import { createRequire } from "node:module";
import { createServer } from "node:http";
import { auth } from "@modelcontextprotocol/sdk/client/auth.js";
import type { OAuthClientProvider } from "@modelcontextprotocol/sdk/client/auth.js";
import type {
  OAuthClientInformation,
  OAuthClientMetadata,
  OAuthTokens,
} from "@modelcontextprotocol/sdk/shared/auth.js";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";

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

/** A free port for the SDK's own callback server to bind. */
async function freePort(): Promise<number> {
  const probe = createServer();
  await new Promise<void>((r) => probe.listen(0, "127.0.0.1", r));
  const { port } = probe.address() as { port: number };
  await new Promise<void>((r) => probe.close(() => r()));
  return port;
}

/** What an MCP client is: it can open a browser and remembers what it got. */
class ScriptedClient implements OAuthClientProvider {
  redirectUrl: string;
  // the usual shape of a desktop client's registration request
  clientMetadata: OAuthClientMetadata;
  authorizeUrl: URL | null = null;
  private info: OAuthClientInformation | null = null;
  private verifier = "";
  private saved: OAuthTokens | null = null;
  constructor(readonly port: number) {
    this.redirectUrl = `http://127.0.0.1:${port}/callback`;
    this.clientMetadata = {
      client_name: "Scripted MCP Client (SDK)",
      redirect_uris: [this.redirectUrl],
      grant_types: ["authorization_code", "refresh_token"],
      response_types: ["code"],
      token_endpoint_auth_method: "client_secret_post",
    };
  }
  clientInformation() {
    return this.info ?? undefined;
  }
  saveClientInformation(info: OAuthClientInformation) {
    this.info = info;
  }
  saveCodeVerifier(verifier: string) {
    this.verifier = verifier;
  }
  codeVerifier() {
    return this.verifier;
  }
  redirectToAuthorization(url: URL) {
    // here a real client opens the system browser
    this.authorizeUrl = url;
  }
  saveTokens(tokens: OAuthTokens) {
    this.saved = tokens;
  }
  tokens() {
    return this.saved ?? undefined;
  }
  invalidateCredentials() {
    this.saved = null;
  }
}

async function main(): Promise<void> {
  const client = new ScriptedClient(await freePort());
  // step 1: the SDK discovers the server, registers the client and builds the
  // URL for the browser; a real client then opens the system browser with it
  const first = await auth(client, {
    serverUrl: `${ORIGIN}/mcp`,
    scope: "mcp",
  });
  check(
    first === "REDIRECT" && !!client.authorizeUrl,
    "the SDK discovered the server, registered the client and asked for the browser",
  );
  const url = client.authorizeUrl!;
  check(
    url.origin === ORIGIN &&
      url.pathname === "/oauth/authorize" &&
      url.searchParams.get("code_challenge_method") === "S256" &&
      url.searchParams.get("resource") === `${ORIGIN}/mcp`,
    "the authorize URL it opens carries S256 and the resource",
  );
  const info = client.clientInformation();
  check(
    !!info && !("client_secret" in (info ?? {})),
    "registered as a public client (no secret)",
  );

  // the client's callback listener, which catches the code
  let code = "";
  const callback = createServer((req, res) => {
    code = new URL(req.url ?? "/", ORIGIN).searchParams.get("code") ?? "";
    res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
    res.end("<h1>Signed in — you can close this tab.</h1>");
  });
  await new Promise<void>((r) => callback.listen(client.port, "127.0.0.1", r));

  // step 2: the browser, scripted: sign in, approve
  const browser = await chromium.launch({ executablePath: CHROME });
  const page = await browser.newPage();
  await page.goto(url.toString(), { waitUntil: "domcontentloaded" });
  await page.waitForLoadState("networkidle");
  await page.locator("input").first().fill(USER);
  await page.locator("button[type=submit]").click();
  await page.locator("input[type=password]").first().waitFor();
  await page.locator("input[type=password]").first().fill(PASS);
  await page.locator("button[type=submit]").click();
  await page.waitForURL((u: URL) => u.pathname === "/oauth/consent", {
    timeout: 30000,
  });
  await page.getByRole("button", { name: "允许" }).click();
  await page.waitForURL((u: URL) => u.port === String(client.port), {
    timeout: 30000,
  });
  await browser.close();
  callback.close();
  check(!!code, "the client's listener caught the code");

  // step 3: the SDK swaps the code (PKCE) and keeps the token
  const second = await auth(client, {
    serverUrl: `${ORIGIN}/mcp`,
    authorizationCode: code,
  });
  const header = `Bearer ${client.tokens()?.access_token ?? ""}`;
  check(
    second === "AUTHORIZED" && /^Bearer inv_/.test(header),
    "the SDK exchanged the code for a token",
  );
  const tokens = client.tokens();
  check(
    tokens?.token_type === "Bearer" && tokens.expires_in === 30 * 86_400,
    "and kept it as a 30-day Bearer token",
  );

  // and uses it on the transport, exactly as a client would
  const transport = new StreamableHTTPClientTransport(
    new URL(`${ORIGIN}/mcp`),
    {
      requestInit: { headers: { Authorization: header } },
      authProvider: client,
    },
  );
  const mcp = new Client({ name: "oauth-sdk-smoke", version: "0" });
  await mcp.connect(transport);
  const who = (await mcp.callTool({ name: "whoami", arguments: {} })) as {
    structuredContent?: Record<string, unknown>;
  };
  check(
    who.structuredContent?.signedIn === true,
    "whoami through the SDK client: signed in",
  );
  const list = (await mcp.callTool({
    name: "list_campaigns",
    arguments: {},
  })) as {
    structuredContent?: Record<string, unknown>;
  };
  check(
    Array.isArray(list.structuredContent?.personal),
    "list_campaigns through the SDK client",
  );
  await transport.close();

  // the token is one of the user's personal access tokens
  const mine = await (
    await fetch(`${ORIGIN}/api/me`, { headers: { authorization: header } })
  ).json();
  check(mine.user?.name != null, "the same token works on the ordinary API");
  const rev = await fetch(`${ORIGIN}/oauth/revoke`, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      token: header.slice(7),
      client_id: info!.client_id,
    }).toString(),
  });
  check(rev.status === 200, "revoked again (clean-up)");
}

main()
  .catch((e) => {
    failed++;
    console.error(e);
  })
  .finally(() => {
    console.log(
      failed ? `\n${failed} check(s) FAILED` : "\nall SDK OAuth checks passed",
    );
    process.exit(failed ? 1 : 0);
  });
