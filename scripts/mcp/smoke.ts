/**
 * Smoke test of the MCP endpoint against a running site.
 *
 *   node --import tsx scripts/mcp/smoke.ts [baseUrl] [usernameOrEmail] [password]
 *
 * Full run (needs a user who may upload): signs in through the `login` tool,
 * creates a personal campaign, uploads a small file, waits for recognition,
 * exercises items / titles / export, deletes what it made, then checks the
 * access-token path (create a token, use it on /mcp and on /api, revoke it).
 *
 *   READ_ONLY=1 node --import tsx scripts/mcp/smoke.ts <baseUrl> <user> <pass>
 *
 * touches nothing: sign-in, listing, one CSV export, and a token that is
 * revoked again.
 */
/* eslint-disable @typescript-eslint/no-explicit-any -- tool results are read loosely on purpose */
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";

const [
  BASE = "http://localhost:10752",
  USER = "admin@t.cn",
  PASS = "adminpass123",
] = process.argv.slice(2);
const READ_ONLY = process.env.READ_ONLY === "1";
const ORIGIN = BASE.replace(/\/$/, "");

let failed = 0;
function check(ok: unknown, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failed++;
}

async function connect(headers: Record<string, string> = {}) {
  const transport = new StreamableHTTPClientTransport(new URL(`${BASE}/mcp`), {
    requestInit: { headers },
  });
  const client = new Client({ name: "invoicer-smoke", version: "0.0.0" });
  await client.connect(transport);
  return { client, transport };
}
type Client_ = Client;
const call = (c: Client_, name: string, args: Record<string, unknown> = {}) =>
  c.callTool({ name, arguments: args });
const data = (r: unknown): Record<string, any> =>
  (r as { structuredContent?: Record<string, any> }).structuredContent ??
  JSON.parse((r as { content: { text: string }[] }).content[0]!.text);
const isErr = (r: unknown) => !!(r as { isError?: boolean }).isError;
const errText = (r: unknown) =>
  ((r as { content: { text: string }[] }).content ?? [])
    .map((x) => x.text)
    .join(" ");

// ---------- HTTP with a cookie session (to mint an access token) ----------
async function signInCookies(): Promise<string> {
  const r = await fetch(`${BASE}/api/auth/sign-in/email`, {
    method: "POST",
    headers: { "content-type": "application/json", origin: ORIGIN },
    body: JSON.stringify({ email: USER, password: PASS }),
  });
  if (!r.ok) throw new Error(`sign-in failed: ${r.status}`);
  const cookie = r.headers
    .getSetCookie()
    .map((c) => c.split(";")[0])
    .join("; ");
  if (!cookie) throw new Error("sign-in set no cookie");
  return cookie;
}

async function main(): Promise<void> {
  // ---------- A. the login tool ----------
  const a = await connect();
  check(
    (await data(await call(a.client, "whoami"))).signedIn === false,
    "whoami before login: not signed in",
  );
  const tools = await a.client.listTools();
  console.log(
    `     ${tools.tools.length} tools: ${tools.tools.map((t) => t.name).join(", ")}`,
  );
  // not a tool error but HTTP 401: what makes a client open the browser
  const denied = await call(a.client, "list_campaigns").catch(
    (e: Error & { code?: number }) => e,
  );
  check(
    denied instanceof Error && denied.code === 401,
    "a tool before login is refused with HTTP 401",
  );
  // an unknown account, so repeated runs do not lock the real one
  const bad = await call(a.client, "login", {
    identifier: `nobody-${Date.now()}`,
    password: "definitely-wrong",
  });
  check(
    isErr(bad) && /Wrong username or password/.test(errText(bad)),
    "login with a wrong password is refused",
  );
  const who = await data(
    await call(a.client, "login", { identifier: USER, password: PASS }),
  );
  check(
    who.signedIn === true && who.via === "login",
    `login as ${who.user?.username}`,
  );
  const list = await data(await call(a.client, "list_campaigns"));
  const existing = [
    ...list.personal,
    ...list.organizations,
    ...list.collaborations,
  ];
  check(
    Array.isArray(list.personal),
    `list_campaigns: ${existing.length} campaign(s)`,
  );
  if (existing[0]) {
    const d = await data(
      await call(a.client, "get_campaign", { campaign_id: existing[0].id }),
    );
    check(
      typeof d.has_pending === "boolean" && Array.isArray(d.invoices),
      `get_campaign #${existing[0].id}: ${d.invoices.length} file(s)`,
    );
    const csv = await data(
      await call(a.client, "export_campaign", {
        campaign_id: existing[0].id,
        format: "csv",
      }),
    );
    check(
      typeof csv.csv === "string" && csv.csv.length > 0,
      "export_campaign csv",
    );
  }
  const parsed = await data(
    await call(a.client, "parse_invoice_title", {
      text: "名称：宁波诺丁汉大学\n税号：1233000077647510XG",
    }),
  );
  check(parsed.taxId === "1233000077647510XG", "parse_invoice_title");

  if (!READ_ONLY) {
    const created = await data(
      await call(a.client, "create_campaign", {
        name: `MCP smoke ${new Date().toISOString()}`,
        title: "宁波诺丁汉大学",
        tax_id: "1233000077647510XG",
      }),
    );
    const cid: number = created.campaign_id;
    check(typeof cid === "number", `create_campaign #${cid}`);

    const unsupported = await call(a.client, "upload_files", {
      campaign_id: cid,
      files: [
        {
          filename: "a.exe",
          content_base64: Buffer.from("x").toString("base64"),
        },
      ],
    });
    check(
      isErr(unsupported) && /Unsupported file type/.test(errText(unsupported)),
      "an unsupported file type is refused",
    );
    const up = await data(
      await call(a.client, "upload_files", {
        campaign_id: cid,
        files: [
          {
            filename: "smoke.xml",
            content_base64: Buffer.from("<EInvoice/>").toString("base64"),
          },
        ],
      }),
    );
    check(
      up.uploaded?.length === 1,
      `upload_files (base64): id ${up.uploaded?.[0]?.id}`,
    );
    let detail: Record<string, any> = {};
    for (let i = 0; i < 30; i++) {
      detail = await data(
        await call(a.client, "get_campaign", { campaign_id: cid }),
      );
      if (!detail.has_pending) break;
      await new Promise((r) => setTimeout(r, 2000));
    }
    check(
      detail.has_pending === false,
      `recognition finished: status ${detail.invoices?.[0]?.status}`,
    );
    const invoiceId: number | undefined = detail.invoices?.[0]?.id;
    // items are proposed, never created on their own: propose → confirm
    const prop = await data(
      await call(a.client, "propose_items", { campaign_id: cid }),
    );
    check(
      prop.clusters?.length === 1 &&
        prop.clusters[0].invoices?.[0] === invoiceId &&
        prop.leftover?.length === 0,
      "propose_items: one cluster for the lone file, nothing written",
    );
    const confirmed = await data(
      await call(a.client, "confirm_item_proposal", {
        campaign_id: cid,
        groups: [{ name: "确认的条目", invoiceIds: [invoiceId] }],
      }),
    );
    check(
      confirmed.items?.[0]?.name === "确认的条目" &&
        confirmed.items[0].invoiceCount === 1,
      "confirm_item_proposal creates the item with the file attached",
    );

    const item = await data(
      await call(a.client, "create_item", {
        campaign_id: cid,
        name: "测试条目",
        note: "from the MCP smoke test",
        payers: [{ name: "张三", amount: 60 }, { name: "李四" }],
      }),
    );
    check(item.item?.payers?.length === 2, "create_item with two payers");
    if (invoiceId) {
      await call(a.client, "assign_invoices_to_item", {
        campaign_id: cid,
        invoice_ids: [invoiceId],
        item_id: item.item.id,
      });
    }
    // a total has to be known before an over-total split can be seen
    if (invoiceId) {
      const fixed = await call(a.client, "set_invoice_amount", {
        campaign_id: cid,
        invoice_id: invoiceId,
        amount: 100,
      });
      check(
        !isErr(fixed) ||
          /Not your upload|Forbidden|forbidden/.test(errText(fixed)),
        "set_invoice_amount",
      );
    }
    const over = await call(a.client, "update_item", {
      campaign_id: cid,
      item_id: item.item.id,
      payers: [{ name: "张三", amount: 1e9 }],
    });
    check(
      isErr(over) && /exceed/.test(errText(over)),
      "payer amounts over the item total are refused",
    );
    const renamed = await data(
      await call(a.client, "update_item", {
        campaign_id: cid,
        item_id: item.item.id,
        name: "测试条目（已改名）",
        quantity: 3,
      }),
    );
    check(
      renamed.item?.name === "测试条目（已改名）" &&
        renamed.item?.quantity === 3,
      "update_item",
    );
    const items = await data(
      await call(a.client, "list_items", { campaign_id: cid }),
    );
    // the confirmed one and the one made with create_item
    const withPayers = items.items?.find(
      (i: { name: string }) => i.name === "测试条目（已改名）",
    );
    check(
      items.items?.length === 2 && withPayers?.payers.length === 2,
      "list_items",
    );

    // clean up what this run made
    for (const inv of detail.invoices ?? [])
      await call(a.client, "delete_file", {
        campaign_id: cid,
        invoice_id: inv.id,
      });
    await call(a.client, "delete_item", {
      campaign_id: cid,
      item_id: item.item.id,
    });
    const after = await data(
      await call(a.client, "get_campaign", { campaign_id: cid }),
    );
    check(after.invoices.length === 0, "delete_file / delete_item");
    const wrongName = await call(a.client, "delete_campaign", {
      campaign_id: cid,
      confirm_name: "not the name",
    });
    check(
      isErr(wrongName) && /name/.test(errText(wrongName)),
      "delete_campaign refuses a wrong confirmation name",
    );
    const gone = await data(
      await call(a.client, "delete_campaign", {
        campaign_id: cid,
        confirm_name: detail.name,
      }),
    );
    check(gone.ok === true, "delete_campaign");
    const missing = await call(a.client, "get_campaign", { campaign_id: cid });
    check(
      isErr(missing) && /404/.test(errText(missing)),
      "a deleted campaign is gone",
    );
  }

  const out = await data(await call(a.client, "logout"));
  check(out.signedIn === false, "logout");
  check(
    (await data(await call(a.client, "whoami"))).signedIn === false,
    "whoami after logout",
  );
  await a.transport.close();

  // ---------- B. an access token ----------
  const cookie = await signInCookies();
  const made = await (
    await fetch(`${BASE}/api/account/tokens`, {
      method: "POST",
      headers: { cookie, "content-type": "application/json" },
      body: JSON.stringify({ name: "mcp smoke" }),
    })
  ).json();
  check(/^inv_/.test(made.secret), `token created (${made.token?.prefix}…)`);
  const auth = { authorization: `Bearer ${made.secret}` };

  const me = await (await fetch(`${BASE}/api/me`, { headers: auth })).json();
  check(me.user?.name != null, "/api/me with the token");
  const anonymous = await (
    await fetch(`${BASE}/api/me`, {
      headers: { authorization: "Bearer inv_notarealtoken" },
    })
  ).json();
  check(anonymous.user === null, "/api/me with a bad token: nobody");

  const b = await connect(auth);
  const viaToken = await data(await call(b.client, "whoami"));
  check(
    viaToken.signedIn === true && viaToken.via === "token",
    "whoami with the token on /mcp",
  );
  const byToken = await data(await call(b.client, "list_campaigns"));
  check(Array.isArray(byToken.personal), "list_campaigns with the token");
  await b.transport.close();

  const revoked = await fetch(`${BASE}/api/account/tokens/${made.token.id}`, {
    method: "DELETE",
    headers: { cookie },
  });
  const afterRevoke = await (
    await fetch(`${BASE}/api/me`, { headers: auth })
  ).json();
  check(
    revoked.ok && afterRevoke.user === null,
    "a revoked token authenticates nobody",
  );

  // ---------- C. the endpoint's own rules ----------
  const get = await fetch(`${BASE}/mcp`);
  const noSession = await fetch(`${BASE}/mcp`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
  });
  const wrongType = await fetch(`${BASE}/mcp`, {
    method: "POST",
    headers: { "content-type": "text/plain" },
    body: "x",
  });
  check(
    get.status === 405 && noSession.status === 400 && wrongType.status === 415,
    `GET /mcp ${get.status}, no session ${noSession.status}, wrong content-type ${wrongType.status}`,
  );
  const init = await fetch(`${BASE}/mcp`, {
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
        clientInfo: { name: "curl", version: "0" },
      },
    }),
  });
  const sid = init.headers.get("mcp-session-id");
  const gone = await fetch(`${BASE}/mcp`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "mcp-session-id": "no-such-session",
    },
    body: JSON.stringify({ jsonrpc: "2.0", id: 2, method: "tools/list" }),
  });
  check(
    init.status === 200 && !!sid && gone.status === 404,
    `initialize issues a session; an unknown session is ${gone.status}`,
  );
}

main()
  .catch((e) => {
    failed++;
    console.error(e);
  })
  .finally(() => {
    console.log(failed ? `\n${failed} check(s) FAILED` : "\nall checks passed");
    process.exit(failed ? 1 : 0);
  });
