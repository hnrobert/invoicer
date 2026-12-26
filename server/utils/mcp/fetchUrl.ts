/**
 * Fetch a file from a URL for `upload_files` — the server downloads what the
 * caller points at, so only public https addresses are followed: anything
 * that resolves to a private address (the Docker network's `postgres`,
 * `paddleocr`, the host's own services, link-local metadata) is refused, and
 * the request is pinned to the address that was checked so DNS cannot swap
 * it afterwards. Plain `node:` modules only, so this is unit-testable.
 */
import { lookup } from "node:dns/promises";
import { get } from "node:https";

/** IPv4 blocks that never hold a public site. */
const PRIVATE_V4 = [
  "0.0.0.0/8",
  "10.0.0.0/8",
  "100.64.0.0/10",
  "127.0.0.0/8",
  "169.254.0.0/16",
  "172.16.0.0/12",
  "192.168.0.0/16",
  "224.0.0.0/4",
].map((cidr) => {
  const [ip, bits] = cidr.split("/");
  const net = ipToNum(ip!);
  const mask =
    bits === "32" ? 0xffffffff : ~((1 << (32 - Number(bits))) - 1) >>> 0;
  return { net: (net & mask) >>> 0, mask };
});

function ipToNum(ip: string): number {
  const o = ip.split(".").map(Number);
  return ((o[0]! << 24) | (o[1]! << 16) | (o[2]! << 8) | o[3]!) >>> 0;
}

/** False for private, loop-back, link-local and malformed addresses. */
export function isPublicIp(ip: string): boolean {
  const v = ip.toLowerCase();
  const mapped = /^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/.exec(v);
  if (mapped) return isPublicIp(mapped[1]!);
  if (v.includes(":")) {
    if (v === "::" || v === "::1") return false;
    const first = parseInt(v.split(":")[0] || "0", 16);
    if ((first & 0xfe00) === 0xfc00) return false; // fc00::/7
    if ((first & 0xffc0) === 0xfe80) return false; // fe80::/10
    return true;
  }
  const o = ip.split(".").map(Number);
  if (o.length !== 4 || o.some((n) => !Number.isInteger(n) || n < 0 || n > 255))
    return false;
  const n = ipToNum(ip);
  return !PRIVATE_V4.some((b) => (n & b.mask) >>> 0 === b.net);
}

/** The URL as a checked `URL`: https only, no credentials in it. */
export function checkUrl(raw: string): URL {
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    throw new Error("Not a valid URL");
  }
  if (u.protocol !== "https:") {
    throw new Error("Only https:// URLs can be fetched");
  }
  if (u.username || u.password) {
    throw new Error("The URL must not contain a username or password");
  }
  return u;
}

/** Resolve a host to one public address; refuses hosts with none. */
export async function resolvePublic(
  host: string,
): Promise<{ address: string; family: number }> {
  const all = await lookup(host, { all: true });
  if (!all.length) throw new Error(`Host not found: ${host}`);
  const bad = all.find((a) => !isPublicIp(a.address));
  if (bad) throw new Error("Refused: the address is private");
  return all[0]!;
}

interface Once {
  status: number;
  location?: string;
  contentType?: string;
  body: Buffer;
}

function requestOnce(
  u: URL,
  addr: { address: string; family: number },
  maxBytes: number,
  timeoutMs: number,
): Promise<Once> {
  return new Promise((resolve, reject) => {
    const req = get(
      {
        hostname: u.hostname,
        port: u.port || 443,
        path: `${u.pathname}${u.search}`,
        headers: { "user-agent": "invoicer-mcp", accept: "*/*" },
        // pinned to the address that was checked
        lookup: (_hostname, opts, cb) => {
          const wantsAll = typeof opts === "object" && opts.all;
          if (wantsAll) cb(null, [addr]);
          else cb(null, addr.address, addr.family);
        },
        timeout: timeoutMs,
      },
      (res) => {
        const status = res.statusCode ?? 0;
        const redirect = [301, 302, 303, 307, 308].includes(status);
        if (redirect) {
          res.resume();
          resolve({
            status,
            location: res.headers.location,
            body: Buffer.alloc(0),
          });
          return;
        }
        const chunks: Buffer[] = [];
        let size = 0;
        res.on("data", (c: Buffer) => {
          size += c.length;
          if (size > maxBytes) {
            req.destroy(new Error(`File larger than ${maxBytes} bytes`));
            return;
          }
          chunks.push(c);
        });
        res.on("end", () =>
          resolve({
            status,
            contentType: Array.isArray(res.headers["content-type"])
              ? res.headers["content-type"][0]
              : res.headers["content-type"],
            body: Buffer.concat(chunks),
          }),
        );
        res.on("error", reject);
      },
    );
    req.on("timeout", () => req.destroy(new Error("Download timed out")));
    req.on("error", reject);
    req.end();
  });
}

export interface FetchedFile {
  data: Buffer;
  filename: string;
  contentType?: string;
}

const REDIRECTS = 3;

/** Download a file; each redirect is checked like the first address. */
export async function fetchUrl(
  raw: string,
  maxBytes: number,
  timeoutMs = 20_000,
): Promise<FetchedFile> {
  let current = checkUrl(raw);
  for (let hop = 0; hop <= REDIRECTS; hop++) {
    const addr = await resolvePublic(current.hostname);
    const res = await requestOnce(current, addr, maxBytes, timeoutMs);
    if (res.location) {
      current = checkUrl(new URL(res.location, current).toString());
      continue;
    }
    if (res.status !== 200) {
      throw new Error(`The server answered ${res.status}`);
    }
    let name: string;
    try {
      name = decodeURIComponent(current.pathname.split("/").pop() ?? "");
    } catch {
      name = "";
    }
    return {
      data: res.body,
      contentType: res.contentType,
      filename: name || "upload.bin",
    };
  }
  throw new Error("Too many redirects");
}
