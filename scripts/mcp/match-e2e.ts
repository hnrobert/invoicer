/**
 * End-to-end check of item matching (propose → confirm) against a running
 * site, through a real browser plus the API.
 *
 *   PLAYWRIGHT_MODULES=… PG_URL=postgres://… node --import tsx scripts/mcp/match-e2e.ts [baseUrl] [user] [pass] [otherUser]
 *
 * `user` must be able to create campaigns; `otherUser` (same password) owns
 * an organisation, for the member-permission check. Receipts are inserted as
 * recognised rows with SQL (recognition needs the OCR sidecar). Every
 * campaign it creates is deleted at the end.
 */
import { createRequire } from "node:module";
import { readFileSync } from "node:fs";

const [
  BASE = "http://localhost:10753",
  USER = "mcpTester",
  PASS = "Mcpsmoke-Pass-2026",
  OTHER = "mcpFriend",
] = process.argv.slice(2);
const ORIGIN = BASE.replace(/\/$/, "");
const FX = `${process.env.HOME}/.cache/inv-tools/fx`;
const CHROME = `${process.env.HOME}/Library/Caches/ms-playwright/chromium_headless_shell-1243/chrome-headless-shell-mac-arm64/chrome-headless-shell`;
const MODS = process.env.PLAYWRIGHT_MODULES;
const require_ = createRequire(MODS ? `${MODS}/` : import.meta.url);
const { chromium } = require_("playwright");
// pg comes from the repo, Playwright from the scratch tools
const { Client: Pg } = createRequire(import.meta.url)("pg");

let failed = 0;
function check(ok: unknown, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failed++;
}

async function main(): Promise<void> {
  const db = new Pg({ connectionString: process.env.PG_URL });
  await db.connect();
  /** A receipt as the recognizer would leave it. */
  const receipt = async (
    campaignId: number,
    uploader: string,
    amount: number,
    merchant: string,
    name: string,
  ) => {
    const r = await db.query(
      `INSERT INTO invoices (campaign_id, uploader_id, kind, extracted_merchant, filename, saved_path, file_type, status, review_state, reason, extracted_amount, amount_in_total, raw_text, processed_at)
       VALUES ($1,$2,'receipt',$3,$4,'fx/' || $4::text,'image','manual','draft','Receipt/order screenshot recognized — pending invoice pairing',$5,false,'',$6) RETURNING id`,
      [campaignId, uploader, merchant, name, amount, new Date()],
    );
    return r.rows[0].id as number;
  };

  const browser = await chromium.launch({ executablePath: CHROME });
  const page = await browser.newPage({
    viewport: { width: 1320, height: 900 },
  });
  const errors: string[] = [];
  page.on("pageerror", (e: Error) => errors.push(e.message));
  /** Signs out any current session first, then signs in as `name`. The sign-in
   *  endpoint allows three attempts per ten seconds; a fourth waits. */
  const signIn = async (name: string) => {
    for (let attempt = 1; ; attempt++) {
      await page.request.post(`${ORIGIN}/api/auth/sign-out`, {
        headers: { origin: ORIGIN, "content-type": "application/json" },
        data: {},
      });
      await page.goto(`${ORIGIN}/login`, { waitUntil: "domcontentloaded" });
      await page.waitForLoadState("networkidle");
      await page.locator("input").first().fill(name);
      await page.locator("button[type=submit]").click();
      await page.locator("input[type=password]").first().waitFor();
      await page.locator("input[type=password]").first().fill(PASS);
      await page.locator("button[type=submit]").click();
      const left = await page
        .waitForURL((u: URL) => !u.pathname.startsWith("/login"), {
          timeout: 15000,
        })
        .then(
          () => true,
          () => false,
        );
      const who = ((await (await page.request.get(`${ORIGIN}/api/me`)).json())
        .user ?? null) as { name?: string } | null;
      if (left || who?.name === name) return;
      if (attempt >= 4) throw new Error(`could not sign in as ${name}`);
      await new Promise((r) => setTimeout(r, 11000));
    }
  };
  await signIn(USER);
  const me = (await (await page.request.get(`${ORIGIN}/api/me`)).json())
    .user as { id: string };
  const made: number[] = [];
  const createCampaign = async (name: string, organizationId?: string) => {
    const c = await (
      await page.request.post(`${ORIGIN}/api/campaign`, {
        data: {
          name,
          title: "宁波诺丁汉大学",
          tax_id: "1233000077647510XG",
          ...(organizationId ? { organization_id: organizationId } : {}),
        },
      })
    ).json();
    made.push(c.campaign_id);
    return c.campaign_id as number;
  };

  // campaigns a crashed earlier run left behind
  const stale = (
    await (await page.request.get(`${ORIGIN}/api/campaigns`)).json()
  ).personal as { id: number; name: string }[];
  for (const c of stale.filter((x) => /^match e2e/.test(x.name)))
    await page.request.delete(`${ORIGIN}/api/campaigns/${c.id}`, {
      data: { confirm: c.name },
    });

  // ---------- 1. the Items tab: two entry points ----------
  const cid = await createCampaign("match e2e");
  const url = `${ORIGIN}/personal/${cid}`;
  await page.goto(url);
  await page.waitForLoadState("networkidle");
  await page.waitForTimeout(500);
  const text = async () =>
    (await page.locator("body").innerText()).replace(/\s+/g, " ");
  check(
    (await page.getByRole("button", { name: "从文件添加" }).isVisible()) &&
      (await page.getByRole("button", { name: "手动添加" }).isVisible()),
    "the Items tab offers 从文件添加 and 手动添加",
  );
  const newItemForm = page.getByRole("button", { name: /新建条目/ });
  check((await newItemForm.count()) === 0, "the manual form starts closed");
  await page.getByRole("button", { name: "手动添加" }).click();
  await page.waitForTimeout(150);
  check((await newItemForm.count()) === 1, "手动添加 opens the form");
  await page.getByRole("button", { name: "手动添加" }).click();
  await page.waitForTimeout(150);

  // ---------- 2. upload from the Items tab → the match view opens by itself ----------
  await page
    .locator("input[type=file]")
    .setInputFiles([`${FX}/fan.xml`, `${FX}/pen.xml`]);
  await page.getByText("匹配结果").waitFor({ timeout: 60000 });
  check(
    true,
    "after the files are recognised the match view opens without a reload",
  );
  let t = await text();
  check(
    /透扇/.test(t) && /中性笔/.test(t),
    "one card per invoice, named by the goods line (not the file name)",
  );
  const cards = page.locator(".grid > div");
  check((await cards.count()) === 2, `two cards (${await cards.count()})`);
  const itemsNow = await (
    await page.request.get(`${ORIGIN}/api/campaigns/${cid}/items`)
  ).json();
  check(itemsNow.items.length === 0, "nothing was created before confirming");

  // rename a card, then confirm
  const nameInputs = cards.locator("input");
  await nameInputs.first().fill("透扇×200");
  await page.getByRole("button", { name: /^确认/ }).click();
  await page
    .getByText("匹配结果")
    .waitFor({ state: "detached", timeout: 15000 });
  await page.waitForTimeout(800);
  t = await text();
  check(
    /透扇×200/.test(t) && /中性笔/.test(t),
    "confirm creates the items with the names shown",
  );
  check(
    !(await page.getByText("待归类").count()),
    "the pending banner is gone",
  );
  const items1 = (
    await (
      await page.request.get(`${ORIGIN}/api/campaigns/${cid}/items`)
    ).json()
  ).items as {
    id: number;
    name: string;
    invoiceCount: number;
    actualTotal: number | null;
    hasEvidence: boolean;
  }[];
  check(
    items1.length === 2 && items1.every((i) => i.invoiceCount === 1),
    "each item holds its one file",
  );
  check(
    items1.find((i) => i.name === "透扇×200")?.actualTotal === 210,
    "the item total comes from the recognised amount",
  );

  // ---------- 3. a receipt that arrives later is proposed for the existing item ----------
  const fan = items1.find((i) => i.name === "透扇×200")!;
  await receipt(cid, me.id, 210, "宁波某某印刷有限公司", "fan-order.jpg");
  await page.goto(url);
  await page.waitForLoadState("networkidle");
  await page.waitForTimeout(500);
  t = await text();
  check(/1 个文件待归类/.test(t), "the banner counts the new receipt");
  await page.getByRole("button", { name: "去匹配" }).click();
  await page.getByText("匹配结果").waitFor({ timeout: 15000 });
  t = await text();
  check(
    /已有条目/.test(t) && /金额一致/.test(t) && /fan-order\.jpg/.test(t),
    "it is proposed on the existing item, by amount",
  );
  await page.getByRole("button", { name: /^确认/ }).click();
  await page
    .getByText("匹配结果")
    .waitFor({ state: "detached", timeout: 15000 });
  await page.waitForTimeout(800);
  const fanAfter = (
    (
      await (
        await page.request.get(`${ORIGIN}/api/campaigns/${cid}/items`)
      ).json()
    ).items as typeof items1
  ).find((i) => i.id === fan.id)!;
  check(
    fanAfter.invoiceCount === 2 && fanAfter.hasEvidence,
    "the receipt is attached to the existing item",
  );

  // ---------- 4. a single file: move it out and back, then confirm ----------
  await page.locator("input[type=file]").setInputFiles(`${FX}/bag.xml`);
  await page.getByText("匹配结果").waitFor({ timeout: 60000 });
  t = await text();
  check(/文件袋/.test(t), "a lone file is proposed as one item");
  await page
    .locator('span[draggable="true"] button[title="移到未归类"]')
    .first()
    .click();
  await page.waitForTimeout(200);
  check(
    await page.getByRole("button", { name: /^确认/ }).isDisabled(),
    "with the file in 未归类 there is nothing to confirm",
  );
  await page.locator('span[draggable="true"]').first().click();
  // the keyboard route: pick the card as the target, move
  const targetSelect = page.locator("select").filter({ hasText: "选择目标" });
  await targetSelect.selectOption({ index: 1 });
  await page.getByRole("button", { name: "移动", exact: true }).click();
  await page.waitForTimeout(200);
  check(
    !(await page.getByRole("button", { name: /^确认/ }).isDisabled()),
    "moving it back with 移到… re-enables 确认",
  );
  await page.getByRole("button", { name: /^确认/ }).click();
  await page
    .getByText("匹配结果")
    .waitFor({ state: "detached", timeout: 15000 });
  await page.waitForTimeout(800);
  const items2 = (
    await (
      await page.request.get(`${ORIGIN}/api/campaigns/${cid}/items`)
    ).json()
  ).items as typeof items1;
  check(items2.length === 3, `three items now (${items2.length})`);

  // ---------- 5. confirming the same files again is refused ----------
  const bag = (
    (await (await page.request.get(`${ORIGIN}/api/campaigns/${cid}`)).json())
      .invoices as { id: number; filename: string; itemId: number | null }[]
  ).find((i) => i.filename === "bag.xml")!;
  const replay = await page.request.post(
    `${ORIGIN}/api/campaigns/${cid}/items/confirm`,
    { data: { groups: [{ name: "again", invoiceIds: [bag.id] }] } },
  );
  check(
    replay.status() === 409,
    "a file that is already attached is refused (409)",
  );
  const proposal = await (
    await page.request.get(`${ORIGIN}/api/campaigns/${cid}/items/proposal`)
  ).json();
  check(
    proposal.clusters.length === 0 && proposal.leftover.length === 0,
    "nothing left to sort",
  );

  // ---------- 6. a plain member: own files yes, others' items no ----------
  await signIn(OTHER);
  const org = (
    await (
      await page.request.get(`${ORIGIN}/api/auth/organization/list`)
    ).json()
  )[0] as { id: string; slug: string };
  const shared = await createCampaign("match e2e shared", org.id);
  const managerItem = (
    await (
      await page.request.post(`${ORIGIN}/api/campaigns/${shared}/items`, {
        data: { name: "管理员的条目" },
      })
    ).json()
  ).item as { id: number };
  await page.request.post(`${ORIGIN}/api/campaigns/${shared}/collaborators`, {
    data: {
      email: `${USER.toLowerCase().replace(/^mcp/, "mcp.")}@example.com`,
    },
  });
  await signIn(USER);
  const upload = await page.request.post(
    `${ORIGIN}/api/campaigns/${shared}/upload`,
    {
      multipart: {
        files: {
          name: "fan.xml",
          mimeType: "application/xml",
          buffer: readFileSync(`${FX}/fan.xml`),
        },
      },
    },
  );
  check(
    upload.status() === 200,
    "the member can upload to the shared campaign",
  );
  await new Promise((r) => setTimeout(r, 2500));
  const uploaded = (
    await (await page.request.get(`${ORIGIN}/api/campaigns/${shared}`)).json()
  ).invoices as { id: number; uploaderId: string; itemId: number | null }[];
  const mineUp = uploaded.find(
    (i) => i.uploaderId === me.id && i.itemId == null,
  )!;
  const forbidden = await page.request.post(
    `${ORIGIN}/api/campaigns/${shared}/items/confirm`,
    { data: { groups: [{ itemId: managerItem.id, invoiceIds: [mineUp.id] }] } },
  );
  check(
    forbidden.status() === 403,
    "…but may not attach it to the manager's item (403)",
  );
  const own = await page.request.post(
    `${ORIGIN}/api/campaigns/${shared}/items/confirm`,
    { data: { groups: [{ name: "成员自己的条目", invoiceIds: [mineUp.id] }] } },
  );
  check(own.status() === 200, "…and may make an item of their own file");

  check(
    errors.length === 0,
    `no page errors (${errors.slice(0, 2).join("; ")})`,
  );

  // ---------- clean up ----------
  await signIn(OTHER);
  for (const id of made) {
    const c = (await (
      await page.request.get(`${ORIGIN}/api/campaigns/${id}`)
    ).json()) as { name: string; organization_id: string | null };
    if (c.organization_id)
      await page.request.delete(`${ORIGIN}/api/campaigns/${id}`, {
        data: { confirm: c.name },
      });
  }
  await signIn(USER);
  for (const id of made) {
    const r = await page.request.get(`${ORIGIN}/api/campaigns/${id}`);
    if (r.status() !== 200) continue;
    const c = (await r.json()) as { name: string };
    await page.request.delete(`${ORIGIN}/api/campaigns/${id}`, {
      data: { confirm: c.name },
    });
  }
  const left = (await (
    await page.request.get(`${ORIGIN}/api/campaigns`)
  ).json()) as { personal: { name: string }[] };
  console.log(
    `     personal campaigns left: ${left.personal.map((c) => c.name).join(" | ") || "none"}`,
  );
  await browser.close();
  await db.end();
}

main()
  .catch((e) => {
    failed++;
    console.error(e);
  })
  .finally(() => {
    console.log(
      failed
        ? `\n${failed} check(s) FAILED`
        : "\nall item-matching checks passed",
    );
    process.exit(failed ? 1 : 0);
  });
