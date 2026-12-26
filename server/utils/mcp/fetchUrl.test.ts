// Run: node --import tsx --test server/utils/mcp/fetchUrl.test.ts
import assert from "node:assert/strict";
import { test } from "node:test";
import { checkUrl, isPublicIp } from "./fetchUrl";

test("private and special addresses are refused", () => {
  for (const ip of [
    "10.0.0.1",
    "10.1.2.3",
    "172.16.0.1",
    "172.31.255.254",
    "192.168.50.1",
    "127.0.0.1",
    "169.254.169.254",
    "100.64.0.1",
    "0.0.0.0",
    "224.0.0.1",
    "::1",
    "::",
    "fd00::1",
    "fe80::1",
    "::ffff:192.168.1.1",
    "::ffff:127.0.0.1",
    "not-an-ip",
    "1.2.3",
    "1.2.3.999",
  ])
    assert.equal(isPublicIp(ip), false, ip);
});

test("public addresses pass", () => {
  for (const ip of [
    "1.1.1.1",
    "8.8.8.8",
    "172.15.255.255",
    "172.32.0.1",
    "100.63.255.255",
    "100.128.0.1",
    "2606:4700::1111",
    "2400:3200::1",
    "::ffff:8.8.8.8",
  ])
    assert.equal(isPublicIp(ip), true, ip);
});

test("only plain https URLs are fetched", () => {
  assert.equal(
    checkUrl("https://example.com/a.pdf?x=1").hostname,
    "example.com",
  );
  assert.throws(() => checkUrl("http://example.com/a.pdf"), /https/);
  assert.throws(() => checkUrl("ftp://example.com/a.pdf"), /https/);
  assert.throws(
    () => checkUrl("https://user:pw@example.com/a.pdf"),
    /password/,
  );
  assert.throws(() => checkUrl("not a url"), /valid URL/);
});
