// Run: node --import tsx --test shared/automatch.test.ts
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  goodsName,
  isGenericGoods,
  merchantShort,
  proposeClusters,
  type ExistingAnchor,
  type ProposalFile,
} from "./automatch";

let nextId = 0;
const file = (
  kind: ProposalFile["kind"],
  amount: number | null,
  o: Partial<ProposalFile> = {},
): ProposalFile => ({
  id: ++nextId,
  kind,
  amount,
  text: "",
  merchant: null,
  orderNo: null,
  filename: `f${nextId}.pdf`,
  ...o,
});
const bill = (amount: number | null, o: Partial<ProposalFile> = {}) =>
  file("invoice", amount, o);
const receipt = (amount: number | null, o: Partial<ProposalFile> = {}) =>
  file("receipt", amount, o);
const anchor = (
  itemId: number,
  bills: ProposalFile[],
  name = `item ${itemId}`,
): ExistingAnchor => ({ itemId, name, bills, evs: [] });

const run = (
  bills: ProposalFile[],
  evs: ProposalFile[],
  existing: ExistingAnchor[] = [],
  existingNames: string[] = existing.map((a) => a.name),
) => proposeClusters({ bills, evs, existing, existingNames });

test("an invoice and a receipt of the same amount make one item", () => {
  const b = bill(116.2, { text: "*生产生活服务*餐饮服务 1.0 109.62" });
  const e = receipt(116.2);
  const p = run([b], [e]);
  assert.equal(p.clusters.length, 1);
  assert.deepEqual(
    [
      p.clusters[0]!.invoices,
      p.clusters[0]!.evidence,
      p.clusters[0]!.pass,
      p.clusters[0]!.confidence,
    ],
    [[b.id], [e.id], "exact", "high"],
  );
  assert.deepEqual(p.leftover, []);
});

test("the order number quoted in the invoice pairs them whatever the amounts", () => {
  const b = bill(172, { text: "电子客票号：6610064 订单 20261204001 乘车" });
  const e = receipt(172.5, { orderNo: "20261204001" });
  const p = run([b], [e]);
  assert.equal(p.clusters[0]!.pass, "orderNo");
  assert.equal(p.clusters[0]!.confidence, "high");
});

test("a receipt uploaded after its invoice was confirmed lands on the existing item", () => {
  const e = receipt(100);
  const p = run([], [e], [anchor(7, [bill(100)])]);
  assert.equal(p.clusters.length, 1);
  assert.equal(p.clusters[0]!.itemId, 7);
  assert.deepEqual(p.clusters[0]!.evidence, [e.id]);
  assert.deepEqual(p.clusters[0]!.invoices, []);
  assert.equal(p.clusters[0]!.pass, "exact");
});

test("a receipt covering a whole item equals the item's invoices' sum", () => {
  const e = receipt(190);
  const p = run([], [e], [anchor(3, [bill(140), bill(50)], "定金+尾款")]);
  assert.equal(p.clusters[0]?.itemId, 3);
  assert.equal(p.clusters[0]?.name, "定金+尾款");
});

test("the tax relation pairs a net-of-VAT receipt with its invoice's item", () => {
  const e = receipt(55.91);
  const p = run([], [e], [anchor(4, [bill(56.47)])]);
  assert.equal(p.clusters[0]?.pass, "taxRate");
  assert.equal(p.clusters[0]?.confidence, "medium");
});

test("a receipt that fits two existing items is left over as ambiguous", () => {
  const e = receipt(100);
  const p = run([], [e], [anchor(1, [bill(100)]), anchor(2, [bill(100)])]);
  assert.deepEqual(p.clusters, []);
  assert.equal(p.leftover[0]?.reason, "ambiguous");
  assert.deepEqual(p.leftover[0]?.candidates, ["1", "2"]);
});

test("one screenshot for two same-seller invoices", () => {
  const b1 = bill(670.5, { merchant: "某某公司" });
  const b2 = bill(670.5, { merchant: "某某公司" });
  const p = run([b1, b2], [receipt(1341)]);
  assert.equal(p.clusters.length, 1);
  assert.deepEqual(p.clusters[0]!.invoices, [b1.id, b2.id]);
  assert.equal(p.clusters[0]!.pass, "evidenceSum");
});

test("the superseded invoice (equal to the pair's sum) is reported, not made an item", () => {
  const old = bill(1341, { merchant: "某某公司" });
  const b1 = bill(670.5, { merchant: "某某公司", text: "*文具*卡套 1 670.5" });
  const b2 = bill(670.5, { merchant: "某某公司", text: "*文具*卡套 1 670.5" });
  const p = run([old, b1, b2], [receipt(1341)]);
  assert.equal(p.clusters.length, 1);
  assert.deepEqual(p.clusters[0]!.invoices, [b1.id, b2.id]);
  assert.equal(p.leftover[0]?.id, old.id);
  assert.equal(p.leftover[0]?.reason, "supersededDuplicate");
});

test("two same-amount receipts for one invoice: nothing is guessed", () => {
  const b = bill(50);
  const e1 = receipt(50);
  const e2 = receipt(50);
  const p = run([b], [e1, e2]);
  assert.equal(p.clusters.length, 1);
  assert.equal(p.clusters[0]!.pass, "single");
  assert.deepEqual(p.clusters[0]!.evidence, []);
  assert.deepEqual(
    p.leftover.map((l) => [l.id, l.reason]),
    [
      [e1.id, "ambiguous"],
      [e2.id, "ambiguous"],
    ],
  );
});

test("a receipt with no readable amount is left over as noAmount", () => {
  const p = run([bill(30)], [receipt(null)]);
  assert.equal(p.leftover[0]?.reason, "noAmount");
});

test("an unrelated receipt is left over as noMatch", () => {
  const p = run([bill(30)], [receipt(888)]);
  assert.equal(p.clusters[0]?.pass, "single");
  assert.equal(p.leftover[0]?.reason, "noMatch");
});

test("generic goods are named with the seller, never alone", () => {
  const b = bill(116.2, {
    text: "*生产生活服务*餐饮服务 1.0 109.62",
    merchant: "浙江金拱门食品有限公司宁波宏泰餐厅",
  });
  const p = run([b], [receipt(116.2)]);
  assert.equal(p.clusters[0]!.name, "餐饮服务·浙江金拱门食品宁波宏泰");
  assert.equal(isGenericGoods("餐饮服务"), true);
  assert.equal(isGenericGoods("卡套"), false);
});

test("the file name is never used as the item name", () => {
  const b = bill(172, {
    filename: "26319166100016737636.pdf",
    merchant: "中国国家铁路集团有限公司",
  });
  const p = run([b], []);
  assert.equal(p.clusters[0]!.name, "中国国家铁路集团");
  const bare = run([bill(163, { filename: "26939133284003923787.pdf" })], []);
  assert.equal(bare.clusters[0]!.name, "¥163.00");
  assert.equal(bare.clusters[0]!.confidence, "medium");
});

test("a structured e-invoice names the item by its 项目名称 line", () => {
  const b = bill(22.36, {
    text: "项目名称：客运服务费\n销售方名称：杭州携华网络科技有限公司宁波分公司\n金额：22.36",
    merchant: "杭州携华网络科技有限公司宁波分公司",
  });
  assert.equal(goodsName(b), "客运服务费");
  // too generic to stand alone, so the seller rides along
  assert.equal(
    run([b], []).clusters[0]!.name,
    "客运服务费·杭州携华网络科技宁波",
  );
});

test("the same goods from two sellers merge; a re-purchase stays separate", () => {
  const k1 = bill(50, { merchant: "甲店", text: "*文具*卡套 带挂绳 1 50" });
  const k2 = bill(60, { merchant: "乙店", text: "*文具*卡套 1 60" });
  const p = run([k1, k2], [receipt(50), receipt(60)]);
  assert.equal(p.clusters.length, 1);
  assert.equal(p.clusters[0]!.pass, "goodsMerge");
  assert.deepEqual(p.clusters[0]!.invoices, [k1.id, k2.id]);

  const c1 = bill(300, { merchant: "甲店", text: "*日用品*陶瓷杯 100 300" });
  const c2 = bill(300, { merchant: "乙店", text: "*日用品*陶瓷杯 100 300" });
  const q = run([c1, c2], [receipt(300), receipt(300)]);
  assert.equal(q.clusters.length, 2);
});

test("two items that would share a name get different ones", () => {
  const b1 = bill(210, {
    merchant: "宁波某印刷厂",
    text: "*印刷品*透扇 200 210",
  });
  const b2 = bill(210, {
    merchant: "义乌某制品厂",
    text: "*印刷品*透扇 200 210",
  });
  const p = run([b1, b2], [receipt(210), receipt(210)]);
  // identical goods from different sellers in quantity: two items
  assert.equal(p.clusters.length, 2);
  assert.notEqual(p.clusters[0]!.name, p.clusters[1]!.name);
  assert.ok(p.clusters[0]!.name.startsWith("透扇"));
});

test("a proposed name never repeats an existing item's name", () => {
  const b = bill(210, { text: "*印刷品*透扇 200 210" });
  const p = run([b], [], [], ["透扇"]);
  assert.notEqual(p.clusters[0]!.name, "透扇");
});

test("nothing in, nothing out", () => {
  assert.deepEqual(run([], []), { clusters: [], leftover: [] });
});

test("seller shortening", () => {
  assert.equal(
    merchantShort("浙江金拱门食品有限公司宁波宏泰餐厅"),
    "浙江金拱门食品宁波宏泰",
  );
  assert.equal(merchantShort("中国国家铁路集团有限公司"), "中国国家铁路集团");
  assert.equal(
    merchantShort("杭州携华网络科技有限公司宁波分公司"),
    "杭州携华网络科技宁波",
  );
  assert.equal(merchantShort("某某（宁波）有限公司"), "某某");
  assert.equal(merchantShort(null), null);
});
