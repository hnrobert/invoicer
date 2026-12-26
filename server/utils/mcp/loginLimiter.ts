/**
 * Sign-in attempts through the MCP `login` tool, per caller address and per
 * account: at most `MAX` failures in `WINDOW_MS`. Better Auth's own limiter
 * sits in front of its HTTP handler only, so a tool that signs users in has
 * to count for itself. In memory — one server process, like the e-mail
 * limiter; it starts over on a restart.
 */
const WINDOW_MS = 10 * 60_000;
const MAX = 5;

const failures = new Map<string, number[]>();

function recent(key: string): number[] {
  const since = Date.now() - WINDOW_MS;
  const kept = (failures.get(key) ?? []).filter((t) => t > since);
  if (kept.length) failures.set(key, kept);
  else failures.delete(key);
  return kept;
}

/** False once a key has failed too often in the window. */
export function loginAllowed(...keys: string[]): boolean {
  return keys.every((k) => recent(k).length < MAX);
}

export function recordLoginFailure(...keys: string[]): void {
  const now = Date.now();
  for (const k of keys) failures.set(k, [...recent(k), now]);
}

/** How long until the window lets a key through again, in seconds. */
export function loginRetryAfter(...keys: string[]): number {
  const oldest = Math.min(
    ...keys.map((k) => recent(k)[0] ?? Number.POSITIVE_INFINITY),
  );
  return Number.isFinite(oldest)
    ? Math.max(1, Math.ceil((oldest + WINDOW_MS - Date.now()) / 1000))
    : 0;
}
