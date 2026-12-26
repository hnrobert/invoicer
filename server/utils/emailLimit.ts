/**
 * Rate limiting for outbound transactional emails — two independent dimensions:
 *
 *  • Per-target (recipient address), per flow ({@link checkEmailSend}).
 *  • Per-account (the authenticated sender), aggregated across all flows they
 *    initiate ({@link checkAccountSend}).
 *
 * Both are OFF by default: an unset or 0 cap means unlimited, so a send is
 * never refused unless an operator opts into a cap through the environment:
 *
 *   MAIL_TARGET_PER_MINUTE / MAIL_TARGET_PER_DAY
 *   MAIL_ACCOUNT_PER_MINUTE / MAIL_ACCOUNT_PER_DAY
 *
 * Every check records the attempt. Once an address confirms receipt — a
 * verification code of theirs is accepted — {@link clearEmailLimits} forgets
 * what that address has accumulated. In-memory, single-instance; counters are
 * sliding windows of timestamps.
 */
import type { EmailLimitResult } from "email-poster";

/** A cap read from the environment; unset, blank, 0 or not-a-number = unlimited. */
function cap(name: string): number {
  return Math.max(0, Math.trunc(Number(process.env[name]) || 0));
}

const WINDOW_MINUTE = 60_000;
const WINDOW_DAY = 86_400_000;

/** target sends: `${flow}\n${email}` → timestamps */
const targetSends = new Map<string, number[]>();
/** account sends: userId → timestamps */
const accountSends = new Map<string, number[]>();

function within(
  stamps: number[] | undefined,
  now: number,
  window: number,
): number[] {
  return (stamps ?? []).filter((t) => now - t < window);
}

/** Decide against a per-minute and a per-day cap; a refused attempt is not recorded. */
function judge(
  sends: number[],
  now: number,
  perMinute: number,
  perDay: number,
  scope: EmailLimitResult["scope"],
): EmailLimitResult {
  const day = within(sends, now, WINDOW_DAY);
  if (perDay > 0 && day.length >= perDay)
    return {
      allowed: false,
      reason: "day",
      dailyCount: day.length + 1,
      dailyLimit: perDay,
      scope,
    };
  const minute = within(day, now, WINDOW_MINUTE);
  if (perMinute > 0 && minute.length >= perMinute) {
    const retryInSeconds = Math.max(
      1,
      Math.ceil(((minute[0] ?? now) + WINDOW_MINUTE - now) / 1000),
    );
    return {
      allowed: false,
      reason: "minute",
      dailyCount: day.length + 1,
      dailyLimit: perDay,
      scope,
      retryInSeconds,
    };
  }
  return {
    allowed: true,
    dailyCount: day.length + 1,
    dailyLimit: perDay,
    scope,
  };
}

/** Check `key` in `sends` and record the attempt when it is allowed. */
function check(
  sends: Map<string, number[]>,
  key: string,
  now: number,
  perMinute: number,
  perDay: number,
  scope: EmailLimitResult["scope"],
): EmailLimitResult {
  const r = judge(sends.get(key) ?? [], now, perMinute, perDay, scope);
  if (r.allowed)
    sends.set(key, [...within(sends.get(key) ?? [], now, WINDOW_DAY), now]);
  return r;
}

/** Per-recipient cap for `flow` ('report' | 'test' | 'email-verification'). */
export function checkEmailSend(
  flow: string,
  email: string,
  now: Date = new Date(),
): EmailLimitResult {
  const key = `${flow}\n${email}`;
  return check(
    targetSends,
    key,
    now.getTime(),
    cap("MAIL_TARGET_PER_MINUTE"),
    cap("MAIL_TARGET_PER_DAY"),
    "address",
  );
}

/** Per-account cap (aggregated across flows). */
export function checkAccountSend(
  userId: number | string,
  now: Date = new Date(),
): EmailLimitResult {
  const key = String(userId);
  return check(
    accountSends,
    key,
    now.getTime(),
    cap("MAIL_ACCOUNT_PER_MINUTE"),
    cap("MAIL_ACCOUNT_PER_DAY"),
    "account",
  );
}

/**
 * The address has confirmed receipt (its verification code was accepted):
 * forget everything it accumulated, in every flow.
 */
export function clearEmailLimits(email: string): void {
  const suffix = `\n${email}`;
  for (const key of targetSends.keys())
    if (key.endsWith(suffix)) targetSends.delete(key);
}

/** Forget all recorded sends (tests / deliberate reset). */
export function resetEmailLimits(): void {
  targetSends.clear();
  accountSends.clear();
}

/** Build the HTTP error for a blocked send (reads its own limit/scope). */
export function emailLimitError(r: EmailLimitResult): {
  statusCode: number;
  statusMessage: string;
} {
  const statusMessage =
    r.reason === "minute"
      ? `Sending too frequently — retry in ${r.retryInSeconds ?? 60}s`
      : r.scope === "address"
        ? `This email has hit its daily send limit (${r.dailyLimit}/day)`
        : `Your account has hit its daily send limit (${r.dailyLimit}/day)`;
  return { statusCode: 429, statusMessage };
}
