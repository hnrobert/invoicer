/**
 * Proposes which uploaded files belong to one reimbursement item — the pure
 * half of the matcher: no database, no I/O, shared by the server and the
 * browser, runs under `node --import tsx --test`. The server loads the
 * campaign's unattached files (and its existing items as anchors) and calls
 * `proposeClusters` (`automatch.service.ts`); items are created only once the
 * user confirms what the proposal says. The types and `PASS_RANK` are what the
 * review view (`ItemMatch.vue`) is written against.
 *
 * Signals run strongest-first. Every pass needs an UNAMBIGUOUS candidate — a
 * wrong suggestion is worse than a file left in the "unassigned" pool:
 *
 *   1. order number quoted in the invoice body
 *   2. evidence = SUM of 2-3 same-seller invoices (before exact: a ¥1341
 *      screenshot documents 2× ¥670.50 invoices, not the lone ¥1341 one)
 *   3. exact amount, seller-bridged when several evidences compete
 *   4. net-vs-gross (evidence = invoice / (1+VAT)), tightest fit only
 *   5. N:M same-seller amount windows of equal size
 *   6. near amount (unique within max(¥1, 3%)), seller-bridge as fallback
 *   7. invoice = SUM of 2 leftover evidences (¥140 + ¥50 deposit = ¥190)
 *   8. a leftover evidence joins a cluster by amount or goods name
 *   9. clusters whose goods tokens overlap merge into one item
 *
 * Evidence that matches no new invoice is tried against EXISTING items
 * (anchors) by order number, exact amount, tax rate, then near amount — the
 * receipt uploaded the day after its invoice was confirmed.
 */

export type FileKind = "invoice" | "receipt" | "quotation";

export type ProposalPass =
  | "orderNo"
  | "evidenceSum"
  | "exact"
  | "taxRate"
  | "window"
  | "near"
  | "invoiceSum"
  | "adoptAmount"
  | "adoptGoods"
  | "goodsMerge"
  | "single";

export type Confidence = "high" | "medium" | "low";

export interface ProposalFile {
  id: number;
  kind: FileKind;
  /** `manualAmount ?? extractedAmount` — what the operator sees. */
  amount: number | null;
  text: string;
  merchant: string | null;
  orderNo: string | null;
  filename: string;
}

/** An item that already exists, with the files attached to it. */
export interface ExistingAnchor {
  itemId: number;
  name: string;
  bills: ProposalFile[];
  evs: ProposalFile[];
}

export interface ProposalCluster {
  /** Stable within one proposal ("c1", "c2"…), for the UI and for leftover candidates. */
  key: string;
  /** Suggested name; "" when nothing is known (no goods line, no seller, no amount). */
  name: string;
  /** New invoice files of the item. */
  invoices: number[];
  /** Receipts / quotations supporting it. */
  evidence: number[];
  /** Set when the cluster only adds evidence to an existing item. */
  itemId: number | null;
  pass: ProposalPass;
  confidence: Confidence;
}

export type LeftoverReason =
  "noAmount" | "ambiguous" | "noMatch" | "supersededDuplicate";

export interface ProposalLeftover {
  id: number;
  kind: FileKind;
  amount: number | null;
  reason: LeftoverReason;
  /** Item ids (existing items) and cluster keys it could belong to. */
  candidates: string[];
}

export interface ItemProposal {
  clusters: ProposalCluster[];
  leftover: ProposalLeftover[];
}

/** Goods names too generic to name an item on their own. */
const GENERIC = [
  "餐饮费",
  "餐饮服务",
  "其他食品",
  "食品",
  "服务",
  "设计",
  "制作",
  "文宣品",
  "印刷",
];

export function isGenericGoods(name: string): boolean {
  return GENERIC.some((w) => name.includes(w) && name.length <= w.length + 3);
}

/** Display order of the badges: the stronger passes first. */
export const PASS_RANK: Record<ProposalPass, number> = {
  orderNo: 0,
  evidenceSum: 1,
  exact: 2,
  taxRate: 3,
  window: 4,
  near: 5,
  invoiceSum: 6,
  adoptAmount: 7,
  adoptGoods: 8,
  goodsMerge: 9,
  single: 10,
};

type Bill = ProposalFile;
type Ev = ProposalFile;

const squash = (s: string) => s.replace(/\s/g, "");

/**
 * Goods name from an invoice's text: `*文具*卡套 规格 数量…` → "卡套 规格",
 * or the `项目名称：…` line of a structured (数电票) dump. Null when the text
 * has neither.
 */
export function goodsName(b: Bill): string | null {
  const m = b.text.match(/\*[^*\n]{1,14}\*(.{1,24}?)\s+\d/);
  const name = m?.[1]
    // a unit word of its own ("卡套 个 1 …") — not a goods name that merely
    // ends in one of those characters ("卡套" itself)
    ?.replace(/\s+[把张个件套次箱支盒]\s*$/, "")
    // e-invoices print 规格="无" ("收派服务 无 次 1 …") — drop the filler
    .replace(/\s*无$/g, "")
    .replace(/[\s.。·]+$/, "")
    .trim();
  if (name && name.length >= 2) return name;
  const line = b.text.match(/项目名称[:：]\s*([^\n]{2,40})/);
  const n = line?.[1]?.trim();
  return n && n.length >= 2 ? n : null;
}

/**
 * Seller with its legal form dropped: "浙江金拱门食品有限公司宁波宏泰餐厅"
 * → "浙江金拱门食品宁波宏泰". The form can sit anywhere ("…有限公司宁波分公司"),
 * and a trailing kind of shop ("餐厅", "店") goes too.
 */
export function merchantShort(
  merchant: string | null | undefined,
): string | null {
  if (!merchant) return null;
  const s = merchant
    .replace(/（[^）]*）|\([^)]*\)/g, "")
    .replace(/股份有限公司|有限责任公司|有限公司|合伙企业[^ ]*/g, "")
    .replace(
      /(工作室|商行|经营部|餐厅|饭店|便利店|超市|分公司|公司|店|厂)$/,
      "",
    )
    .trim();
  return s ? [...s].slice(0, 12).join("") : null;
}

/**
 * The bill's SELLER found as a 3-char run in the evidence's text. OCR mangles
 * the first chars ("苑南县益丽" vs "苍南县益丽"), so n-gram overlap, not a
 * full-name match. One direction only: order screenshots carry no 名称 label.
 */
function sellerBridge(ev: Ev, bill: Bill): boolean {
  const merchant = bill.merchant;
  if (!merchant) return false;
  const t = squash(ev.text);
  for (let i = 0; i + 3 <= merchant.length; i++)
    if (t.includes(merchant.slice(i, i + 3))) return true;
  return false;
}

const VAT_RATES = [0.13, 0.09, 0.06, 0.01];
const near = (a: number, b: number) => Math.abs(a - b) <= 0.05;
const sumOf = (xs: { amount: number | null }[]) =>
  xs.reduce((s, x) => s + (x.amount ?? 0), 0);
const exact = (a: number, b: number) => Math.abs(a - b) <= 0.005;

/** A cluster while it is being built; the file ids go into the output. */
interface Cluster {
  key: string;
  name: string;
  itemId: number | null;
  pass: ProposalPass;
  confidence: Confidence;
  bills: Bill[];
  evs: Ev[];
}

export function proposeClusters(input: {
  bills: Bill[];
  evs: Ev[];
  existing: ExistingAnchor[];
  existingNames: string[];
}): ItemProposal {
  const { bills, evs, existing, existingNames } = input;
  const clusters: Cluster[] = [];
  const billCluster = new Map<number, number>();
  const evTaken = new Set<number>();
  /** Why an evidence file was left over, and where it might belong. */
  const maybe = new Map<number, Set<string>>();
  const suggest = (ev: Ev, ...c: string[]) => {
    if (!c.length) return;
    const s = maybe.get(ev.id) ?? new Set<string>();
    for (const x of c) s.add(x);
    maybe.set(ev.id, s);
  };

  const take = (
    bs: Bill[],
    es: Ev[],
    pass: ProposalPass,
    confidence: Confidence,
  ) => {
    const ix = clusters.length;
    clusters.push({
      key: `c${ix + 1}`,
      name: "",
      itemId: null,
      pass,
      confidence,
      bills: [...bs],
      evs: [...es],
    });
    bs.forEach((x) => billCluster.set(x.id, ix));
    es.forEach((x) => evTaken.add(x.id));
  };
  /** Evidence that belongs to an item which already exists. */
  const takeAnchor = (
    a: ExistingAnchor,
    ev: Ev,
    pass: ProposalPass,
    confidence: Confidence,
  ) => {
    clusters.push({
      key: `c${clusters.length + 1}`,
      name: a.name,
      itemId: a.itemId,
      pass,
      confidence,
      bills: [],
      evs: [ev],
    });
    evTaken.add(ev.id);
  };
  const open = () => bills.filter((b) => !billCluster.has(b.id));
  const freeEvs = () => evs.filter((e) => !evTaken.has(e.id));

  // ---- pass 1: order number quoted in the invoice body ----
  for (const ev of evs) {
    if (evTaken.has(ev.id) || !ev.orderNo) continue;
    const digits = squash(ev.orderNo);
    if (digits.length < 8) continue;
    const hit = open().filter((b) => squash(b.text).includes(digits));
    if (hit.length === 1) take([hit[0]!], [ev], "orderNo", "high");
    else if (hit.length > 1) suggest(ev, ...hit.map(() => "?"));
  }
  // … or in a file of an existing item
  for (const ev of evs) {
    if (evTaken.has(ev.id) || !ev.orderNo) continue;
    const digits = squash(ev.orderNo);
    if (digits.length < 8) continue;
    const hit = existing.filter((a) =>
      a.bills.some((b) => squash(b.text).includes(digits)),
    );
    if (hit.length === 1) takeAnchor(hit[0]!, ev, "orderNo", "high");
    else if (hit.length > 1) suggest(ev, ...hit.map((a) => String(a.itemId)));
  }

  // ---- pass 2: evidence = SUM of 2-3 same-seller invoices (±0.05) ----
  for (const ev of evs) {
    if (evTaken.has(ev.id) || ev.amount == null) continue;
    const o = open();
    let found: Bill[] | null = null;
    for (let i = 0; i < o.length && !found; i++) {
      for (let j = i + 1; j < o.length && !found; j++) {
        const p1 = o[i]!;
        const p2 = o[j]!;
        if (
          p1.merchant === p2.merchant &&
          near((p1.amount ?? 0) + (p2.amount ?? 0), ev.amount)
        ) {
          found = [p1, p2];
          break;
        }
        for (let k = j + 1; k < o.length; k++) {
          const p3 = o[k]!;
          if (
            p1.merchant === p3.merchant &&
            near(
              (p1.amount ?? 0) + (p2.amount ?? 0) + (p3.amount ?? 0),
              ev.amount,
            )
          ) {
            found = [p1, p2, p3];
            break;
          }
        }
      }
    }
    if (found) take(found, [ev], "evidenceSum", "high");
  }

  // ---- pass 3: exact amount. When several evidences compete for one bill
  //      the seller-bridged evidence wins; equal-count sets pair in id order
  //      (which of two same-amount screenshots belongs to which of two
  //      same-amount invoices is not derivable from the data). ----
  {
    const seen = new Set<string>();
    for (const ev of [...evs]) {
      if (evTaken.has(ev.id) || ev.amount == null) continue;
      const key = ev.amount.toFixed(2);
      if (seen.has(key)) continue;
      seen.add(key);
      const es = freeEvs().filter((e) => exact(e.amount!, ev.amount!));
      const bs = open().filter(
        (b) => b.amount != null && exact(b.amount, ev.amount!),
      );
      if (!es.length || !bs.length) continue;
      if (es.length === 1 && bs.length === 1) {
        take([bs[0]!], [es[0]!], "exact", "high");
      } else if (bs.length === 1) {
        // several evidences claim the same bill → the bridged one wins
        const bridged = es.filter((e) => sellerBridge(e, bs[0]!));
        if (bridged.length === 1)
          take([bs[0]!], [bridged[0]!], "exact", "high");
        else es.forEach((e) => suggest(e, "?"));
      } else if (es.length === bs.length) {
        const sb = [...bs].sort((a, b) => a.id - b.id);
        const se = [...es].sort((a, b) => a.id - b.id);
        sb.forEach((b, i) => take([b], [se[i]!], "exact", "medium"));
      } else {
        es.forEach((e) => suggest(e, "?"));
      }
    }
  }
  // … or an existing item: the evidence equals one of its invoices, or its
  // invoices' sum (a single screenshot covering a whole item)
  for (const ev of evs) {
    if (evTaken.has(ev.id) || ev.amount == null) continue;
    const hit = existing.filter(
      (a) =>
        a.bills.some((b) => b.amount != null && exact(b.amount, ev.amount!)) ||
        (a.bills.length > 1 && near(sumOf(a.bills), ev.amount!)),
    );
    if (hit.length === 1) takeAnchor(hit[0]!, ev, "exact", "high");
    else if (hit.length > 1) suggest(ev, ...hit.map((a) => String(a.itemId)));
  }

  // ---- pass 4: net vs gross — per BILL, the evidence with the TIGHTEST
  //      b/(1+r) fit. A loose 13% relation also matched a stray ¥50 deposit
  //      screenshot to a ¥56.47 invoice (56.47/1.13 = 49.97) while the real
  //      1% net (55.91) existed — the tightest fit wins. ----
  for (const bill of open()) {
    if (bill.amount == null) continue;
    const fits: { ev: Ev; err: number }[] = [];
    for (const ev of evs) {
      if (evTaken.has(ev.id) || ev.amount == null) continue;
      for (const r of VAT_RATES) {
        const err = Math.abs(bill.amount / (1 + r) - ev.amount);
        if (err <= 0.05) fits.push({ ev, err });
      }
    }
    if (!fits.length) continue;
    fits.sort((a, b) => a.err - b.err);
    const best = fits[0]!;
    const runner = fits[1];
    if (best.err <= 0.01 && (runner == null || best.err < runner.err / 2))
      take([bill], [best.ev], "taxRate", "medium");
  }
  for (const ev of evs) {
    if (evTaken.has(ev.id) || ev.amount == null) continue;
    const fits: { a: ExistingAnchor; err: number }[] = [];
    for (const a of existing)
      for (const b of a.bills)
        for (const r of VAT_RATES) {
          const err = Math.abs((b.amount ?? NaN) / (1 + r) - ev.amount);
          if (Number.isFinite(err) && err <= 0.05) fits.push({ a, err });
        }
    fits.sort((x, y) => x.err - y.err);
    const best = fits[0];
    const runner = fits.find((f) => f.a !== best?.a);
    if (
      best &&
      best.err <= 0.01 &&
      (runner == null || best.err < runner.err / 2)
    )
      takeAnchor(best.a, ev, "taxRate", "medium");
  }

  // ---- pass 5: N:M same-seller amount windows of equal size — e.g. two
  //      ~¥800 screenshots against two ¥800 invoices ----
  {
    const sellers = new Set(
      open()
        .filter((b) => b.amount != null && b.merchant)
        .map((b) => b.merchant),
    );
    for (const s of sellers) {
      const o = open().filter((b) => b.amount != null && b.merchant === s);
      if (o.length < 2) continue;
      const lo = Math.min(...o.map((b) => b.amount!));
      const gw = o.filter(
        (b) => b.amount! >= lo * 0.97 && b.amount! <= lo * 1.06,
      );
      if (gw.length < 2) continue;
      const hi = Math.max(...gw.map((b) => b.amount!));
      const win = freeEvs().filter(
        (ev) =>
          ev.amount != null && ev.amount >= lo * 0.94 && ev.amount <= hi * 1.06,
      );
      if (win.length === gw.length) {
        const sb = [...gw].sort((a, b) => a.id - b.id);
        const se = [...win].sort((a, b) => a.id - b.id);
        sb.forEach((b, i) => take([b], [se[i]!], "window", "medium"));
      }
    }
  }

  // ---- pass 6: near amount — unique within max(¥1, 3%), seller-bridged
  //      fallback when several bills sit inside the window ----
  for (const ev of evs) {
    if (evTaken.has(ev.id) || ev.amount == null) continue;
    const tol = Math.max(1, 0.03 * ev.amount);
    const within = (x: number | null) =>
      x != null && Math.abs(x - ev.amount!) <= tol;
    const hit = open().filter((b) => within(b.amount));
    if (!hit.length) continue;
    const alone =
      hit.length === 1 && !freeEvs().some((o) => o !== ev && within(o.amount));
    if (alone) {
      take([hit[0]!], [ev], "near", "low");
      continue;
    }
    const bridged = hit.filter((b) => sellerBridge(ev, b));
    if (bridged.length === 1) take([bridged[0]!], [ev], "near", "low");
  }
  for (const ev of evs) {
    if (evTaken.has(ev.id) || ev.amount == null) continue;
    const tol = Math.max(1, 0.03 * ev.amount);
    const hit = existing.filter(
      (a) =>
        a.bills.some(
          (b) => b.amount != null && Math.abs(b.amount - ev.amount!) <= tol,
        ) ||
        (a.bills.length > 1 && Math.abs(sumOf(a.bills) - ev.amount!) <= tol),
    );
    if (hit.length === 1) takeAnchor(hit[0]!, ev, "near", "low");
    else if (hit.length > 1) suggest(ev, ...hit.map((a) => String(a.itemId)));
  }

  // ---- pass 7: invoice = SUM of 2 leftover evidences (±0.05) — a ¥190
  //      invoice against a ¥140 payment + ¥50 top-up/deposit screenshot ----
  for (const bill of [...bills]) {
    if (billCluster.has(bill.id) || bill.amount == null) continue;
    const left = freeEvs();
    let done = false;
    for (let i = 0; i < left.length && !done; i++)
      for (let j = i + 1; j < left.length && !done; j++)
        if (
          left[i]!.amount != null &&
          left[j]!.amount != null &&
          near(left[i]!.amount! + left[j]!.amount!, bill.amount!)
        ) {
          take([bill], [left[i]!, left[j]!], "invoiceSum", "medium");
          done = true;
        }
  }

  // ---- pass 8: a leftover evidence joins a cluster when its amount equals
  //      the cluster's invoice sum, or a bill's goods name opens its text ----
  for (const ev of freeEvs()) {
    const squashed = squash(ev.text);
    for (const c of clusters) {
      if (!c.bills.length) continue;
      const sumHit = ev.amount != null && near(sumOf(c.bills), ev.amount);
      const tokHit = c.bills.some((b) => {
        const g = goodsName(b);
        return g != null && squashed.includes(g.slice(0, 2));
      });
      if (sumHit || tokHit) {
        c.evs.push(ev);
        evTaken.add(ev.id);
        break;
      }
    }
  }

  // ---- pass 9: merge clusters whose main bills share a concrete goods
  //      token — two 卡套 purchases from two sellers are ONE project, and so
  //      are the two 酷态科 power banks. Guards against over-merging: the
  //      joining cluster must carry evidence (a bare invoice joining a
  //      complete pair is a superseded duplicate); identical goods token sets
  //      never merge unless the same seller sold a couple of single units
  //      (2× 酷态科 power banks) — a re-purchase (2× 100-piece 陶瓷杯 orders)
  //      stays separate; a joining bill whose amount equals the target's
  //      invoice sum is the replaced old invoice. ----
  {
    const tokenOf = (c: Cluster) => {
      if (!c.bills.length) return [] as string[];
      const g = goodsName(c.bills[0]!) ?? "";
      if (isGenericGoods(g)) return [];
      return [...g.matchAll(/[一-鿿]{2,6}/g)]
        .map((m) => m[0]!)
        .filter((t) => !GENERIC.includes(t));
    };
    const tokenSets = clusters.map(tokenOf);
    for (let i = 0; i < clusters.length; i++) {
      const ti = tokenSets[i]!;
      if (!ti.length || !clusters[i]!.evs.length) continue;
      for (let j = i + 1; j < clusters.length; j++) {
        const tj = tokenSets[j]!;
        if (!tj.length || !clusters[j]!.evs.length) continue;
        const sameSet =
          ti.length === tj.length && ti.every((t) => tj.includes(t));
        if (sameSet) {
          const sameSeller =
            clusters[i]!.bills[0]!.merchant === clusters[j]!.bills[0]!.merchant;
          const qty = (b: Bill) => {
            const m = b.text.match(/\*[^*\n]{1,14}\*.{1,24}?\s+([0-9]{1,4})\b/);
            return m?.[1] ? Number(m[1]) : null;
          };
          const qties = [...clusters[i]!.bills, ...clusters[j]!.bills]
            .map(qty)
            .filter((q): q is number => q != null);
          const smallQty =
            qties.length ===
              clusters[i]!.bills.length + clusters[j]!.bills.length &&
            qties.reduce((x, y) => x + y, 0) <= 3;
          if (!(sameSeller && smallQty)) continue;
        }
        const shares = ti.some(
          (t) =>
            tj.includes(t) || tj.some((u) => u.includes(t) || t.includes(u)),
        );
        if (!shares) continue;
        const jb = clusters[j]!.bills;
        if (
          jb.length === 1 &&
          near(jb[0]!.amount ?? 0, sumOf(clusters[i]!.bills))
        )
          continue;
        const target = clusters[i]!;
        target.bills.push(...jb);
        target.evs.push(...clusters[j]!.evs);
        target.pass = "goodsMerge";
        clusters[j]!.bills = [];
        clusters[j]!.evs = [];
        tokenSets[j] = [];
      }
    }
  }

  // ---- leftovers: an unattached invoice becomes a one-file item; a bill
  //      whose amount equals a cluster's invoice sum is a superseded
  //      duplicate (the ¥1341 invoice the two ¥670.50 replacements retired).
  //      Evidence that matched nothing (or too much) is reported with why. ----
  const dupOf = (b: Bill) =>
    clusters.find(
      (c) => c.bills.length && near(sumOf(c.bills), b.amount ?? -1),
    );
  const leftover: ProposalLeftover[] = [];
  for (const b of open()) {
    const d = dupOf(b);
    if (d)
      leftover.push({
        id: b.id,
        kind: b.kind,
        amount: b.amount,
        reason: "supersededDuplicate",
        candidates: [d.key],
      });
    else take([b], [], "single", "medium");
  }
  for (const ev of freeEvs()) {
    const c = [...(maybe.get(ev.id) ?? [])];
    leftover.push({
      id: ev.id,
      kind: ev.kind,
      amount: ev.amount,
      // a multi-way tie is only a real ambiguity once something actually fit
      reason:
        ev.amount == null ? "noAmount" : c.length ? "ambiguous" : "noMatch",
      candidates: c.filter((x) => x !== "?"),
    });
  }

  // ---- names ----
  const used = new Set(existingNames.map((n) => n.trim().toLowerCase()));
  const out: ProposalCluster[] = [];
  for (const c of clusters) {
    if (!c.bills.length && !c.evs.length) continue; // merged away
    out.push({
      key: c.key,
      itemId: c.itemId,
      pass: c.pass,
      confidence: c.confidence,
      name: c.itemId != null ? c.name : uniqueName(baseName(c), used, c),
      invoices: c.bills.map((b) => b.id),
      evidence: c.evs.map((e) => e.id),
    });
  }
  return { clusters: out, leftover };
}

/** Where the name came from — the UI may say so. */
export type NameSource = "goods" | "seller" | "amount";

function baseName(c: Cluster): { name: string; source: NameSource } {
  const goods = c.bills.map(goodsName).filter((g): g is string => !!g);
  const seller =
    c.bills.map((b) => merchantShort(b.merchant)).find(Boolean) ?? null;
  const concrete = goods.find((g) => !isGenericGoods(g));
  if (concrete) return { name: concrete, source: "goods" };
  // a generic line still tells more than the seller alone: "餐饮服务·麦当劳"
  if (goods[0] && seller)
    return { name: `${goods[0]}·${seller}`, source: "goods" };
  if (goods[0]) return { name: goods[0], source: "goods" };
  if (seller) return { name: seller, source: "seller" };
  const sum = sumOf(c.bills);
  return { name: sum > 0 ? `¥${sum.toFixed(2)}` : "", source: "amount" };
}

/** One name per item: on a clash, add the seller when it differs, then count up. */
function uniqueName(
  base: { name: string; source: NameSource },
  used: Set<string>,
  c: Cluster,
): string {
  let name = base.name;
  if (name && used.has(name.toLowerCase()) && base.source !== "seller") {
    const seller = c.bills.map((b) => merchantShort(b.merchant)).find(Boolean);
    if (seller && !name.includes(seller)) name = `${name}·${seller}`;
  }
  if (!name) return "";
  const lower = name.toLowerCase();
  if (!used.has(lower)) {
    used.add(lower);
    return name;
  }
  for (let n = 2; ; n++) {
    const candidate = `${name} (${n})`;
    if (!used.has(candidate.toLowerCase())) {
      used.add(candidate.toLowerCase());
      return candidate;
    }
  }
}
