/**
 * Parse a pasted block of Chinese invoice-title (开票信息) text into the six
 * fields of the title form. Pure, client-side — no request is made.
 *
 * Handles the shapes people actually copy around:
 *
 *   名称：宁波诺丁汉大学            labelled lines, with ： or : or just a space
 *   纳税人识别号：1233000077647510XG
 *   开户行：中国银行宁波分行
 *   账号：376658330575
 *   地址：宁波市泰康东路199号  电话：0574-88818000
 *
 * plus the same thing run together on one line, and value-only text such as
 * "税号-地址-电话" (recognised by shape).
 */

export interface ParsedTitle {
  title: string;
  taxId: string;
  bankName: string;
  bankAccount: string;
  address: string;
  phone: string;
}

/**
 * The label words people actually write, grouped by the field they mean. A
 * plain list, written out rather than derived, so it is obvious which
 * spellings are understood.
 */
const LABEL_WORDS: [keyof ParsedTitle, string[]][] = [
  [
    "title",
    [
      "公司名称",
      "单位名称",
      "企业名称",
      "客户名称",
      "供应商名称",
      "发票抬头",
      "抬头",
      "名称",
      "公司",
    ],
  ],
  [
    "taxId",
    [
      "统一社会信用代码",
      "纳税人识别号",
      "纳税人识别码",
      "纳税人税号",
      "税识号",
      "信用代码",
      "识别号",
      "税号",
    ],
  ],
  [
    "bankName",
    ["开户银行名称", "开户银行", "开户行名称", "开户行", "收款银行", "银行"],
  ],
  ["bankAccount", ["银行账号", "收款账号", "对公账号", "账号", "帐号", "卡号"]],
  ["address", ["单位地址", "开票地址", "注册地址", "地址"]],
  [
    "phone",
    [
      "联系电话",
      "联系方式",
      "电话号码",
      "手机号码",
      "手机号",
      "电话",
      "手机",
      "号码",
    ],
  ],
];

/** Longest first, so "开户银行名称" wins over "银行". */
const WORD_TO_KEY = new Map<string, keyof ParsedTitle>(
  LABEL_WORDS.flatMap(([key, ws]) => ws.map((w) => [w, key] as const)).sort(
    (a, b) => b[0].length - a[0].length,
  ),
);
const WORDS = [...WORD_TO_KEY.keys()].join("|");
// U+3000 IDEOGRAPHIC SPACE, written as an escape so the source holds no
// irregular whitespace.
const IDEOGRAPHIC_SPACE = "\\u3000";
/** A label, then a colon — or just whitespace — as its separator. */
const NOTE = `(?:\\s*[（(][^（）()]{0,8}[）)])?`; // 名称（抬头）：
const LABELLED_RE = new RegExp(
  `(^|[\\s;；,，|｜])(${WORDS})${NOTE}\\s*(?:[:：＝=]|(?=[\\s${IDEOGRAPHIC_SPACE}]))\\s*`,
);
const NEXT_LABEL_RE = new RegExp(
  `[\\s;；,，|｜](?:${WORDS})${NOTE}\\s*(?:[:：＝=]|(?=[\\s${IDEOGRAPHIC_SPACE}]))`,
);

/** 统一社会信用代码: 18 chars from [0-9A-HJ-NPQRTUWXY]. */
const TAX_ID_RE = /(?<![0-9A-Z])[0-9A-HJ-NPQRTUWXY]{18}(?![0-9A-Z])/;
/** Older all-numeric 税号: 15 digits. */
const OLD_TAX_ID_RE = /(?<![0-9A-Z])[0-9]{15}(?![0-9A-Z])/;
const PHONE_RE =
  /(?<![0-9])(?:1[3-9]\d{9}|0\d{2,3}-?\d{7,8}(?:-\d{1,5})?|400-?\d{3}-?\d{4})(?![0-9])/;
/**
 * A bank account: a digit run of 12+, possibly grouped with spaces/dashes.
 * Never across lines. (Phones are taken out first, so an 11-digit mobile
 * cannot land here; a landline is too short and has a dash-separated shape.)
 */
const ACCOUNT_RE = /(?<![0-9-])[0-9][0-9 \t-]{10,28}[0-9](?![0-9-])/;

const clean = (s: string): string =>
  s
    .replace(/^[\s\-—–·•|｜,，;；]+|[\s\-—–·•|｜,，;；]+$/g, "")
    .replace(/\s+/g, " ")
    .trim();

/**
 * Pull the first labelled pair out of `text`. The label must be a known
 * word; the separator is a colon OR merely whitespace (people paste
 * "纳税人识别号 91330200…"), so the label word itself is the anchor.
 */
function takeLabeled(
  text: string,
): { key: keyof ParsedTitle; value: string; rest: string } | null {
  const m = text.match(LABELLED_RE);
  if (!m) return null;
  const key = WORD_TO_KEY.get(m[2]!);
  if (!key) return null;
  // the value runs to the next known label, or to the end
  const after = text.slice(m.index! + m[0].length);
  const next = after.search(NEXT_LABEL_RE);
  return {
    key,
    value: clean(next >= 0 ? after.slice(0, next) : after),
    rest: next >= 0 ? after.slice(next) : "",
  };
}

/** Remove the first match of `re` from `text`; returns the match and the rest. */
function extract(text: string, re: RegExp): { value: string; rest: string } {
  const m = text.match(re);
  if (!m || m.index == null) return { value: "", rest: text };
  const i = m.index;
  return {
    value: m[0],
    rest: text.slice(0, i) + " " + text.slice(i + m[0].length),
  };
}

export function parseInvoiceTitle(input: string): ParsedTitle {
  const out: ParsedTitle = {
    title: "",
    taxId: "",
    bankName: "",
    bankAccount: "",
    address: "",
    phone: "",
  };
  // Full-width DIGITS and LETTERS (１２３ ＡＢＣ) are common in pasted text
  // and would not match the id patterns — fold those to half-width. Punctuation
  // is left alone: "（个体工商户）" in a company name is the real name and
  // ends up printed on invoices, so it must not be rewritten.
  const text = input
    .replace(/\r\n?/g, "\n")
    .replace(/[０-９Ａ-Ｚａ-ｚ]/g, (c) =>
      String.fromCharCode(c.charCodeAt(0) - 0xfee0),
    )
    .trim();
  if (!text) return out;

  // ── 1. every labelled pair, wherever it sits ──────────────────────
  let rest = text;
  for (let guard = 0; guard < 20; guard++) {
    const hit = takeLabeled(rest);
    if (!hit) break;
    rest = hit.rest;
    if (out[hit.key]) continue;
    out[hit.key] = hit.value;
    // ids typed with spaces/dashes are normalised the same way as the
    // shape-recognised ones below ("6222 0210 0100 1234 567", "0574-8881 8000")
    if (hit.key === "bankAccount")
      out.bankAccount = hit.value.replace(/[\s-]/g, "");
    if (hit.key === "phone") out.phone = hit.value.replace(/\s+/g, "");
  }
  // A labelled value may carry a second thing ("…199号 电话 0574-…"), and
  // the value-only form joins them with a dash ("…199号-0574-8881 8000").
  if (out.address && !out.phone) {
    const ph = out.address.match(PHONE_RE);
    if (ph) {
      out.phone = ph[0].replace(/\s+/g, "");
      out.address = clean(out.address.replace(ph[0], " "));
    }
  }
  // Keep the line breaks: a line is one field in the unlabelled form
  // ("中国银行宁波分行\n376658330575"), and folding them here would glue
  // the bank name to the account number.
  rest = rest
    .split("\n")
    .map((l) => l.replace(/[ \t]+/g, " ").trim())
    .join("\n")
    .trim();

  // ── 2. identify by shape. ORDER MATTERS: take the tax id out of the
  //      text first, so the phone/account searches cannot match inside it. ──
  if (!out.taxId) {
    const hit = extract(rest, TAX_ID_RE);
    const old = hit.value ? hit : extract(rest, OLD_TAX_ID_RE);
    out.taxId = old.value;
    rest = old.rest;
  } else rest = rest.replace(out.taxId, " ");

  if (!out.phone) {
    const hit = extract(rest, PHONE_RE);
    out.phone = hit.value.replace(/\s+/g, "");
    rest = hit.rest;
  } else rest = rest.replace(out.phone, " ");

  if (!out.bankAccount) {
    const hit = extract(rest, ACCOUNT_RE);
    out.bankAccount = hit.value.replace(/[\s-]/g, "");
    rest = hit.rest;
  } else rest = rest.replace(out.bankAccount, " ");

  // ── 3. what is left is name / bank / address, told apart by keywords ─
  const remain = rest
    .split(/[\n;；|｜]| {2,}/)
    .map(clean)
    .filter((s) => s && s.length > 1);
  for (const piece of remain) {
    if (/银行|支行|分行|信用社/.test(piece)) {
      if (!out.bankName) out.bankName = piece;
    } else if (
      /省|市|区|县|路|街|道|号|村|镇|楼|室|巷|弄/.test(piece) &&
      /\d/.test(piece) &&
      !out.address
    ) {
      out.address = piece;
    } else if (!out.title) {
      out.title = piece;
    }
  }
  return out;
}

/** How many fields a parse filled in — drives the "found N fields" hint. */
export function filledCount(p: ParsedTitle): number {
  return Object.values(p).filter((v) => v.trim()).length;
}
