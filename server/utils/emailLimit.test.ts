import assert from "node:assert/strict";
import { test } from "node:test";
import {
  checkAccountSend,
  checkEmailSend,
  clearEmailLimits,
  emailLimitError,
  resetEmailLimits,
} from "./emailLimit.ts";

test("no caps set: every send is allowed", () => {
  resetEmailLimits();
  delete process.env.MAIL_TARGET_PER_MINUTE;
  delete process.env.MAIL_TARGET_PER_DAY;
  delete process.env.MAIL_ACCOUNT_PER_MINUTE;
  delete process.env.MAIL_ACCOUNT_PER_DAY;
  const t0 = new Date("2026-01-01T00:00:00Z");
  for (let i = 0; i < 100; i++) {
    const t = new Date(t0.getTime() + i * 10);
    assert.equal(checkEmailSend("test", "a@b.c", t).allowed, true);
    assert.equal(checkAccountSend(1, t).allowed, true);
  }
});

test("a cap that is set is enforced per recipient and per flow", () => {
  resetEmailLimits();
  process.env.MAIL_TARGET_PER_MINUTE = "1";
  process.env.MAIL_TARGET_PER_DAY = "3";
  delete process.env.MAIL_ACCOUNT_PER_MINUTE;
  delete process.env.MAIL_ACCOUNT_PER_DAY;
  const t0 = new Date("2026-01-01T00:00:00Z");
  const at = (s: number) => new Date(t0.getTime() + s * 1000);
  assert.equal(checkEmailSend("test", "a@b.c", at(0)).allowed, true);
  const second = checkEmailSend("test", "a@b.c", at(5));
  assert.equal(second.allowed, false);
  assert.equal(second.reason, "minute");
  assert.match(emailLimitError(second).statusMessage, /retry in 55s/);
  assert.equal(
    checkEmailSend("test", "other@b.c", at(5)).allowed,
    true,
    "another address is unaffected",
  );
  assert.equal(
    checkEmailSend("report", "a@b.c", at(5)).allowed,
    true,
    "another flow is unaffected",
  );
  assert.equal(checkEmailSend("test", "a@b.c", at(61)).allowed, true);
  assert.equal(checkEmailSend("test", "a@b.c", at(122)).allowed, true);
  const fourth = checkEmailSend("test", "a@b.c", at(183));
  assert.equal(fourth.allowed, false);
  assert.equal(fourth.reason, "day");
  assert.equal(
    emailLimitError(fourth).statusMessage,
    "This email has hit its daily send limit (3/day)",
  );
});

test("a confirmed address starts over", () => {
  resetEmailLimits();
  process.env.MAIL_TARGET_PER_DAY = "1";
  delete process.env.MAIL_TARGET_PER_MINUTE;
  const t0 = new Date("2026-01-01T00:00:00Z");
  assert.equal(checkEmailSend("email-verification", "a@b.c", t0).allowed, true);
  assert.equal(
    checkEmailSend("email-verification", "a@b.c", t0).allowed,
    false,
  );
  clearEmailLimits("a@b.c");
  assert.equal(checkEmailSend("email-verification", "a@b.c", t0).allowed, true);
});

test("account caps aggregate across flows", () => {
  resetEmailLimits();
  delete process.env.MAIL_TARGET_PER_MINUTE;
  delete process.env.MAIL_TARGET_PER_DAY;
  process.env.MAIL_ACCOUNT_PER_DAY = "2";
  delete process.env.MAIL_ACCOUNT_PER_MINUTE;
  const t0 = new Date("2026-01-01T00:00:00Z");
  assert.equal(checkAccountSend(7, t0).allowed, true);
  assert.equal(checkAccountSend(7, t0).allowed, true);
  const third = checkAccountSend(7, t0);
  assert.equal(third.allowed, false);
  assert.equal(
    emailLimitError(third).statusMessage,
    "Your account has hit its daily send limit (2/day)",
  );
  assert.equal(
    checkAccountSend(8, t0).allowed,
    true,
    "another account is unaffected",
  );
  resetEmailLimits();
  assert.equal(checkAccountSend(7, t0).allowed, true);
  for (const k of [
    "MAIL_TARGET_PER_MINUTE",
    "MAIL_TARGET_PER_DAY",
    "MAIL_ACCOUNT_PER_MINUTE",
    "MAIL_ACCOUNT_PER_DAY",
  ])
    delete process.env[k];
});
