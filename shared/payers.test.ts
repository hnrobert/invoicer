// Run: node --import tsx --test shared/payers.test.ts
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  payersNote,
  payersOverTotal,
  payerShares,
  specifiedTotal,
} from "./payers";

const names = (xs: { name: string; amount: number | null }[]) =>
  xs.map((x) => [x.name, x.amount]);

test("every part typed: shown as typed", () => {
  const p = [
    { name: "张三", amount: 100 },
    { name: "李四", amount: 56.2 },
  ];
  assert.deepEqual(names(payerShares(p, 156.2)), [
    ["张三", 100],
    ["李四", 56.2],
  ]);
  assert.equal(specifiedTotal(p), 156.2);
  assert.equal(payersOverTotal(p, 156.2), false);
  assert.equal(payersOverTotal(p, 156.19), true);
});

test("one empty part takes the remainder", () => {
  const p = [
    { name: "张三", amount: 100 },
    { name: "李四", amount: null },
  ];
  const s = payerShares(p, 156.2);
  assert.deepEqual(names(s), [
    ["张三", 100],
    ["李四", 56.2],
  ]);
  assert.equal(s[1]!.specified, false);
  assert.equal(s[0]!.specified, true);
});

test("two empty parts split the remainder to the cent", () => {
  const p = [
    { name: "张三", amount: 10 },
    { name: "李四", amount: null },
    { name: "王五", amount: null },
  ];
  const s = payerShares(p, 100.01);
  assert.equal((s[1]!.amount! + s[2]!.amount! + 10).toFixed(2), "100.01");
  assert.deepEqual(names(s), [
    ["张三", 10],
    ["李四", 45],
    ["王五", 45.01],
  ]);
});

test("a third of 100 adds up exactly", () => {
  const p = [
    { name: "a", amount: null },
    { name: "b", amount: null },
    { name: "c", amount: null },
  ];
  const s = payerShares(p, 100);
  assert.deepEqual(
    s.map((x) => x.amount),
    [33.33, 33.33, 33.34],
  );
  assert.equal(s.reduce((t, x) => t + x.amount!, 0).toFixed(2), "100.00");
});

test("no payers, and a total that is still unknown", () => {
  assert.deepEqual(payerShares([], 50), []);
  const s = payerShares([{ name: "张三", amount: null }], null);
  assert.deepEqual(names(s), [["张三", null]]);
});

test("typed parts over the total leave the empty ones unknown", () => {
  const p = [
    { name: "张三", amount: 120 },
    { name: "李四", amount: null },
  ];
  assert.deepEqual(names(payerShares(p, 100)), [
    ["张三", 120],
    ["李四", null],
  ]);
  assert.equal(payersOverTotal(p, 100), true);
});

test("the claim-form note", () => {
  assert.equal(
    payersNote(
      [
        { name: "张三", amount: 100 },
        { name: "李四", amount: null },
      ],
      156.2,
    ),
    "张三 ¥100.00 · 李四 ¥56.20",
  );
  assert.equal(payersNote([{ name: "张三", amount: null }], null), "张三");
  assert.equal(payersNote([], 10), "");
});
