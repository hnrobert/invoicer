/**
 * Parse a pasted block of Chinese invoice-title (开票信息) text into the six
 * fields of the title form. Pure, client-side — no request is made.
 *
 * The text is read as a list of labels and their values. A label is a known
 * word ("名称", "纳税人识别号", "开户行"…) with an optional short prefix
 * ("购方名称"), or an English one ("Tax ID"), or — at the start of a line —
 * any short run of characters followed by a colon. A label nobody has heard
 * of ("传真：…") still ends the value above it and is dropped together with
 * its own value, so nothing leaks into a neighbouring field. Whatever is left
 * (text with no labels at all) is sorted out by shape: a tax id, a phone
 * number, a long digit run, then bank / address / name by keyword.
 *
 * Shapes that come out right:
 *
 *   名称：宁波诺丁汉大学            one labelled line per field
 *   纳税人识别号 1233000077647510XG colon optional
 *   地址、电话：宁波市…199号 0574-… compound labels
 *   | 名称 | 宁波诺丁汉大学 |        table cells
 *   Name: … Tax ID: …               English labels
 *   宁波诺丁汉大学-1233…-…-0574-…    no labels, joined by dashes
 */

export interface ParsedTitle {
  title: string;
  taxId: string;
  bankName: string;
  bankAccount: string;
  address: string;
  phone: string;
}

type Field = keyof ParsedTitle;
/** A label that belongs to none of the six fields; its value is dropped. */
const IGNORED = null;
type Target = Field | typeof IGNORED;

/** Chinese label words, grouped by the field they mean. */
const ZH_WORDS: [Target, string[]][] = [
  [
    "title",
    [
      "单位名称",
      "公司名称",
      "企业名称",
      "客户名称",
      "供应商名称",
      "购方名称",
      "购买方名称",
      "购货单位",
      "销售方名称",
      "纳税人名称",
      "账户名称",
      "开户名称",
      "发票抬头",
      "抬头",
      "户名",
      "名称",
      "单位",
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
      "税务登记号",
      "税务登记证号",
      "税识号",
      "信用代码",
      "识别号",
      "识别码",
      "税号",
    ],
  ],
  [
    "bankName",
    [
      "开户银行名称",
      "开户银行",
      "开户行名称",
      "开户行",
      "收款银行",
      "收款开户行",
      "所属银行",
      "银行",
    ],
  ],
  [
    "bankAccount",
    [
      "银行账号",
      "银行帐号",
      "收款账号",
      "收款帐号",
      "对公账号",
      "对公帐号",
      "账户",
      "账号",
      "帐号",
      "卡号",
    ],
  ],
  [
    "address",
    ["企业地址", "单位地址", "开票地址", "注册地址", "经营地址", "地址"],
  ],
  [
    "phone",
    [
      "联系人电话",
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
  [
    IGNORED,
    [
      "传真",
      "传真号码",
      "传真号",
      "邮编",
      "邮政编码",
      "电子邮箱",
      "邮箱",
      "网址",
      "网站",
      "备注",
      "说明",
      "开票人",
      "复核人",
    ],
  ],
];

/** English labels, matched without regard to case; "No / Number / ID" may follow. */
const EN_WORDS: [Target, string[]][] = [
  ["title", ["company name", "account name", "name", "title", "company"]],
  [
    "taxId",
    ["tax id", "tax no", "tax number", "tax code", "taxpayer id", "tin", "tax"],
  ],
  ["bankName", ["bank name", "bank"]],
  ["bankAccount", ["account no", "account number", "account", "acct"]],
  ["address", ["address", "add"]],
  ["phone", ["tel", "telephone", "phone", "mobile", "contact"]],
  [IGNORED, ["fax", "email", "e-mail", "zip", "postcode", "remarks", "note"]],
];

/**
 * Words too general to be recognised without a colon: "中国银行 宁波分行"
 * must not split into a bank label and a value.
 */
const ZH_GENERIC = new Set(["公司", "银行", "单位"]);

const longestFirst = (a: string, b: string) => b.length - a.length;

const ZH: Map<string, Target> = new Map(
  ZH_WORDS.flatMap(([key, ws]) => ws.map((w) => [w, key] as const)),
);
const ZH_WORDS_RE = [...ZH.keys()].sort(longestFirst).join("|");
/** Only ever written before a colon, so a prefix may sit in front of them. */
const ZH_BARE_RE = [...ZH.keys()]
  .filter((w) => !ZH_GENERIC.has(w))
  .sort(longestFirst)
  .join("|");

const EN: Map<string, Target> = new Map(
  EN_WORDS.flatMap(([key, ws]) => ws.map((w) => [w, key] as const)),
);
const EN_WORDS_RE = [...EN.keys()].sort(longestFirst).join("|");

// A few characters are written as escapes so the source holds no irregular
// whitespace: U+3000 IDEOGRAPHIC SPACE, U+00A0 NO-BREAK SPACE.
const SPACE = "[\\s\\u3000\\u00a0]";
const PREFIX = "[一-鿿]{0,5}?";
/** An optional note in brackets between the label and the colon: 名称（抬头）： */
const NOTE = `(?:${SPACE}*[（(][^（）()]{0,8}[）)])?`;
const COLON = `[:：=＝]`;
/** At the start of the text, or after a line break / separator (and any indentation). */
const AT_BREAK = `(?:^|(?<=[\\n;；,，|｜\\t][\\t\\u3000\\u00a0 ]{0,20})|(?<=[\\n;；,，|｜\\t]))`;

/**
 * One global scan over the text. Every match is a label; the text between two
 * labels is the first label's value. Alternatives, in the order tried:
 *
 *   1. a Chinese word before a colon — it may be glued to the value before it
 *      ("…宁波分行账号：")
 *   2. the same with a prefix ("购方名称："), which must stand after a break,
 *      so "…有限公司 统一社会信用代码：" cannot lose its "公司" to it
 *   3. an English word before a colon
 *   4. a Chinese word on its own — at a line start or after whitespace
 *   5. at a line start only, any short run of characters before a colon
 */
const LABEL_RE = new RegExp(
  [
    `(${ZH_WORDS_RE})${NOTE}${SPACE}*${COLON}${SPACE}*`,
    // Every alternative starts at the label itself (a look-behind, never a
    // consumed separator), so the known words always win over the unknown one.
    `(?<![一-鿿A-Za-z0-9])(${PREFIX})(${ZH_WORDS_RE})${NOTE}${SPACE}*${COLON}${SPACE}*`,
    `\\b(${EN_WORDS_RE})${SPACE}*(?:no\\.?|number|id|code)?${SPACE}*${COLON}${SPACE}*`,
    `${AT_BREAK}(${ZH_BARE_RE})${NOTE}(?=${SPACE})`,
    `${AT_BREAK}([一-鿿A-Za-z0-9（）()·]{1,12})[\\t ]*[:：][\\t ]*`,
  ].join("|"),
  "gi",
);

/** "地址、电话：" / "开户行及账号：" — one value for two labels. */
const COMPOUND_RE = new RegExp(
  `(${PREFIX})(${ZH_WORDS_RE})${SPACE}*[、/／及或和与]${SPACE}*(${PREFIX})(${ZH_WORDS_RE})${NOTE}(${SPACE}*${COLON})`,
  "g",
);

/** 纳税人识别号 / 统一社会信用代码: 18 chars from [0-9A-HJ-NPQRTUWXY]. */
const TAX_ID_RE = /(?<![0-9A-Z])[0-9A-HJ-NPQRTUWXY]{18}(?![0-9A-Z])/;
/** Older all-numeric 税号: 15 digits. */
const OLD_TAX_ID_RE = /(?<![0-9A-Z])[0-9]{15}(?![0-9A-Z])/;
/** A mobile number: 11 digits, never inside a longer digit run. */
const MOBILE_RE = /(?<![0-9-])1[3-9]\d{9}(?![0-9-])/;
/**
 * A landline: optional +86, an area code in brackets or not, then the number,
 * optionally in two groups; or a 400 hotline.
 */
const LANDLINE_RE =
  /(?<![0-9-])(?:(?:\+?86[-\s]?)?[（(]?0\d{2,3}[）)]?[-\s]?(?:\d{7,8}|\d{3,4}[-\s]\d{4})(?:-\d{1,6})?|400-?\d{3}-?\d{4})(?![0-9-])/;
const PHONE_RE = new RegExp(
  `(?:${MOBILE_RE.source})|(?:${LANDLINE_RE.source})`,
);
/**
 * A bank account: a digit run of 12+, possibly grouped with spaces or dashes.
 * Never across lines, and never a fragment of a longer alphanumerics run.
 */
const ACCOUNT_RE = /(?<![0-9A-Z-])[0-9][0-9 \t-]{10,28}[0-9](?![0-9A-Z-])/;
const BANK_KW_RE = /银行|支行|分行|信用社|农信|信合|bank/i;
const ADDRESS_KW_RE =
  /省|市|区|县|路|街|道|号|村|镇|楼|室|巷|弄|大厦|广场|园区|大道|中心|\bno\b/i;
const NAME_KW_RE =
  /大学|学院|学校|中学|小学|幼儿园|医院|公司|集团|事务所|中心|研究|协会|学会|基金会|政府|委员会|管理局|办事处|银行|工作室|实验室|店|厂|社|局|馆|站|所|院|部|co\.|ltd|inc|llc|gmbh|university|college|school|hospital|bank/i;
/** A line of prose around the data ("开票信息如下"), never a field value. */
const PROSE_RE =
  /如下|谢谢|感谢|请|开票|核对|发票|资料|here|below|please|invoice|thank/i;

/** Trimmed, with runs of whitespace folded to one space and a closing bracket that was never opened dropped. */
function clean(s: string): string {
  let t = s
    .replace(/^[\s\-—–·•|｜,，;；、/]+|[\s\-—–·•|｜,，;；、/]+$/g, "")
    .replace(/\s+/g, " ")
    .trim();
  const opens = (t.match(/[（(]/g) ?? []).length;
  const closes = (t.match(/[）)]/g) ?? []).length;
  if (closes > opens) t = t.replace(/[）)]+$/, "").trimEnd();
  return t;
}

/** The 15- or 18-character id at the start or end of `v`, if there is one. */
function splitTaxId(v: string): { id: string; rest: string } {
  for (const re of [TAX_ID_RE, OLD_TAX_ID_RE]) {
    const m = v.match(re);
    if (!m || m.index == null) continue;
    const rest = clean(v.replace(m[0], " "));
    if (rest) return { id: m[0], rest };
  }
  return { id: "", rest: v };
}

/** The bank account number inside `v`, if there is one. */
function splitAccount(v: string): { account: string; rest: string } {
  const m = v.match(ACCOUNT_RE);
  if (!m || m.index == null) return { account: "", rest: v };
  return {
    account: m[0].replace(/[\s-]/g, ""),
    rest: clean(v.replace(m[0], " ")),
  };
}

function splitPhone(v: string): { phone: string; rest: string } {
  const m = v.match(PHONE_RE);
  if (!m || m.index == null) return { phone: "", rest: v };
  return {
    phone: m[0].replace(/[\s()（）]/g, ""),
    rest: clean(v.replace(m[0], " ")),
  };
}

/**
 * Table cells and bracketed labels rewritten as "label：value": "| 名称 | X |"
 * (a row of label / value pairs when the table is laid out sideways) and
 * "【名称】X".
 */
function rewriteLine(line: string): string {
  const t = line.trim();
  if (t.startsWith("|") && t.endsWith("|")) {
    const cells = t
      .slice(1, -1)
      .split("|")
      .map((c) => c.trim())
      .filter((c, i, all) => c || i < all.length - 1);
    if (cells.length >= 2) {
      const pairs: string[] = [];
      for (let i = 0; i + 1 < cells.length; i += 2)
        pairs.push(`${cells[i]}：${cells[i + 1]}`);
      return pairs.join("；");
    }
  }
  return t
    .replace(/\*\*/g, "")
    .replace(/[【[]([^】\]]{1,12})[】\]]\s*/g, "$1：");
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
    .split("\n")
    .map((l) => rewriteLine(l).replace(/[\u3000\u00a0]/g, " "))
    .join("\n")
    .replace(
      COMPOUND_RE,
      (_m, prefix: string, word: string) => `${prefix}${word}：`,
    )
    .trim();
  if (!text) return out;

  // A value ends where the prose around the data resumes ("…\n请核对，谢谢！"):
  // a line with words like those and no number in it is never part of a value.
  const isProse = (line: string) =>
    PROSE_RE.test(line) && !/\d/.test(line) && line.trim().length <= 40;
  const put = (key: Field, raw: string) => {
    if (out[key] || !raw) return;
    raw = clean(
      raw
        .split("\n")
        .filter((l) => !isProse(l))
        .join("\n"),
    );
    if (!raw) return;
    out[key] =
      key === "bankAccount"
        ? raw.replace(/[\s-]/g, "")
        : key === "phone"
          ? raw.replace(/[\s()（）]/g, "")
          : raw;
  };

  // ── 1. labels and their values ────────────────────────────────────
  let leftover = "";
  let pos = 0;
  let pending: { key: Target; start: number } | null = null;
  LABEL_RE.lastIndex = 0;
  for (let m; (m = LABEL_RE.exec(text));) {
    if (pending) {
      if (pending.key) put(pending.key, text.slice(pending.start, m.index));
    } else leftover += text.slice(pos, m.index) + "\n";
    // groups: 1 word · 2 prefix + 3 word · 4 English · 5 bare word · 6 unknown
    const key: Target =
      m[1] != null
        ? (ZH.get(m[1]) ?? IGNORED)
        : m[3] != null
          ? (ZH.get(m[3]) ?? IGNORED)
          : m[4] != null
            ? (EN.get(m[4].toLowerCase()) ?? IGNORED)
            : m[5] != null
              ? (ZH.get(m[5]) ?? IGNORED)
              : IGNORED;
    const start = m.index + m[0].length;
    pending = { key, start };
    pos = start;
    if (m.index === LABEL_RE.lastIndex) LABEL_RE.lastIndex++;
  }
  if (pending) {
    if (pending.key) put(pending.key, text.slice(pending.start));
  } else leftover += text.slice(pos);

  // One value for two labels. The same splits are applied whatever the label
  // said, so "开户行及账号：中国银行宁波分行 376658330575" lands in both fields.
  if (out.bankName && !out.bankAccount) {
    const { account, rest } = splitAccount(out.bankName);
    out.bankAccount = account;
    out.bankName = rest;
  }
  if (out.bankAccount && !out.bankName) {
    const rest = clean(out.bankAccount.replace(/[0-9\s-]/g, " "));
    if (rest) {
      out.bankName = rest;
      out.bankAccount = out.bankAccount.replace(/[^0-9]/g, "");
    }
  }
  if (out.address && !out.phone) {
    const { phone, rest } = splitPhone(out.address);
    out.phone = phone;
    out.address = rest;
  }
  if (out.phone && !out.address) {
    const { phone, rest } = splitPhone(out.phone);
    if (phone && ADDRESS_KW_RE.test(rest)) {
      out.address = rest;
      out.phone = phone;
    }
  }
  if (out.title && !out.taxId) {
    const { id, rest } = splitTaxId(out.title);
    out.taxId = id;
    out.title = rest;
  }

  // ── 2. what has no labels: identify by shape. The tax id goes first so
  //      the phone / account searches cannot match inside it. ────────────
  const take = (re: RegExp): string => {
    const m = leftover.match(re);
    if (!m || m.index == null) return "";
    leftover =
      leftover.slice(0, m.index) + " " + leftover.slice(m.index + m[0].length);
    return m[0];
  };
  // "…宁波分行-376658330575-宁波市…": a dash that joins values is a break,
  // not part of the number. One between digits is kept ("0574-88180000").
  leftover = leftover.replace(/-(?=\D)|(?<=\D)-/g, " ");
  if (!out.taxId) out.taxId = take(TAX_ID_RE) || take(OLD_TAX_ID_RE);
  if (!out.phone && MOBILE_RE.test(leftover)) out.phone = take(MOBILE_RE);
  // A lone 12-digit run beginning with an area code is a landline, not an
  // account: accounts that start with 0 are the rare ones.
  for (let guard = 0; guard < 5 && !out.bankAccount; guard++) {
    const run = take(ACCOUNT_RE);
    if (!run) break;
    const digits = run.replace(/\D/g, "");
    if (!out.phone && !/ /.test(run) && /^0\d{2,3}-?\d{7,8}$/.test(run))
      out.phone = run.replace(/ /g, "");
    else out.bankAccount = digits;
  }
  if (!out.phone) out.phone = take(LANDLINE_RE).replace(/[\s()（）]/g, "");

  // ── 3. the rest is name / bank / address, told apart by keyword ────
  // Consecutive words belong to one value as long as nothing clearly starts
  // the next one: "中国银行 宁波分行", "Bank of China Ningbo Branch", "宁波市
  // 鄞州区 泰康东路199号". A new line always starts a new value.
  type Kind = "bank" | "addr" | "addrish" | "other";
  const kindOf = (tok: string): Kind | "num" | "word" => {
    if (/^[0-9]+$/.test(tok)) return "num";
    if (BANK_KW_RE.test(tok)) return "bank";
    if (ADDRESS_KW_RE.test(tok)) return /\d/.test(tok) ? "addr" : "addrish";
    if (/^[A-Za-z.]+$/.test(tok)) return "word";
    return "other";
  };
  const runs: { kind: Kind; text: string }[] = [];
  // held in an object: a `let` that starts as null is narrowed to `null`
  // inside the closures below
  const cur: { open: { kind: Kind; toks: string[] } | null } = { open: null };
  const flush = () => {
    // words joined, without the spaces between Chinese ones ("中国银行 宁波分行")
    const o = cur.open;
    if (o && o.toks.length)
      runs.push({
        kind: o.kind,
        text: o.toks.join(" ").replace(/(?<=[一-鿿]) (?=[一-鿿])/g, ""),
      });
    cur.open = null;
  };
  const start = (kind: Kind, tok: string) => {
    flush();
    cur.open = { kind, toks: [tok] };
  };
  for (const line of leftover.split("\n")) {
    flush();
    for (const tok of line.split(/[\s,，;；、|｜/—–]+/)) {
      if (!tok || !/[\p{L}\p{N}]/u.test(tok)) continue;
      const kind = kindOf(tok);
      const o = cur.open;
      // a bare number or an English word continues the value in progress
      if (kind === "num" || kind === "word") {
        if (!o) {
          if (kind === "word") start("other", tok);
        } else {
          if (o.kind === "addrish" && kind === "num") o.kind = "addr";
          o.toks.push(tok);
        }
      } else if (
        o &&
        (o.kind === kind || (o.kind === "addrish" && kind === "addr"))
      ) {
        if (kind === "addr") o.kind = "addr";
        o.toks.push(tok);
      } else start(kind, tok);
    }
  }
  flush();
  const usable = (r: { text: string }) =>
    !PROSE_RE.test(r.text) && r.text.length <= 60 && !/[。！？!?]/.test(r.text);
  if (!out.bankName)
    out.bankName = runs.find((r) => r.kind === "bank" && usable(r))?.text ?? "";
  if (!out.address)
    out.address = runs.find((r) => r.kind === "addr" && usable(r))?.text ?? "";
  if (!out.title) {
    // of one kind, a name-like run is preferred over any other
    const pick = (kind: Kind) =>
      runs
        .filter((r) => r.kind === kind && usable(r))
        .sort(
          (a, b) =>
            Number(NAME_KW_RE.test(b.text)) - Number(NAME_KW_RE.test(a.text)),
        )[0]?.text;
    // a name that reads like an address ("宁波市鄞州某某商贸有限公司") is
    // only a name once no better candidate exists
    out.title = pick("other") ?? pick("addrish") ?? "";
  }
  return out;
}

/** How many fields a parse filled in — drives the "found N fields" hint. */
export function filledCount(p: ParsedTitle): number {
  return Object.values(p).filter((v) => v.trim()).length;
}
