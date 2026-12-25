// Run: node --import tsx --test lib/invoiceTitle.test.ts
import assert from "node:assert/strict";
import { test } from "node:test";
import { parseInvoiceTitle } from "./invoiceTitle";

const UNNC = {
  title: "宁波诺丁汉大学",
  taxId: "1233000077647510XG",
  bankName: "中国银行宁波分行",
  bankAccount: "376658330575",
  address: "宁波市泰康东路199号",
  phone: "0574-88180000",
};
const SHOP = {
  title: "宁波市鄞州某某商贸有限公司",
  taxId: "91330212MA2835C129",
  bankName: "中国工商银行股份有限公司宁波鄞州支行",
  // the account loses its grouping
  bankAccount: "3901210009200123456",
  address: "宁波市鄞州区中河街道天童南路1234号",
  phone: "0574-88181234",
};

/** Every field that `want` names must come out exactly as given. */
function check(input: string, want: Partial<Record<string, string>>) {
  const got = parseInvoiceTitle(input);
  for (const [k, v] of Object.entries(want))
    assert.equal(got[k as keyof typeof got], v, `"${k}" in:\n${input}`);
  return got;
}

test("one labelled line per field (university)", () => {
  check(
    "发票抬头：宁波诺丁汉大学\n税号：1233000077647510XG\n开户银行：中国银行宁波分行\n银行账号：376658330575\n企业地址： 宁波市泰康东路199号\n电话：0574-88180000",
    UNNC,
  );
});

test("full official wording (company)", () => {
  check(
    `单位名称：${SHOP.title}
统一社会信用代码：${SHOP.taxId}
开户银行：${SHOP.bankName}
银行账号：${SHOP.bankAccount}
单位地址：${SHOP.address}
联系电话：${SHOP.phone}`,
    SHOP,
  );
  // the account loses its grouping
  assert.equal(
    parseInvoiceTitle(`账号：${SHOP.bankAccount}`).bankAccount,
    "3901210009200123456",
  );
});

test("half-width colons, blank lines, trailing spaces", () => {
  check(
    `名称: 宁波诺丁汉大学   \n\n税号: 1233000077647510XG \n开户行: 中国银行宁波分行\n账号: 376658330575\n地址: 宁波市泰康东路199号\n电话: 0574-88180000\n\n`,
    UNNC,
  );
});

test("label and value separated by a space or a tab, no colon", () => {
  check(
    "名称 宁波诺丁汉大学\n纳税人识别号 1233000077647510XG\n开户行 中国银行宁波分行\n账号 376658330575\n地址 宁波市泰康东路199号\n电话 0574-88180000",
    UNNC,
  );
  check("名称\t宁波诺丁汉大学\t税号\t1233000077647510XG\t电话\t0574-88180000", {
    title: UNNC.title,
    taxId: UNNC.taxId,
    phone: UNNC.phone,
  });
});

test("everything run together on one line", () => {
  check(
    "名称：宁波诺丁汉大学 税号：1233000077647510XG 开户行：中国银行宁波分行 账号：376658330575 地址：宁波市泰康东路199号 电话：0574-88180000",
    UNNC,
  );
  check(
    "名称：宁波诺丁汉大学，税号：1233000077647510XG；开户行：中国银行宁波分行，账号：376658330575；地址：宁波市泰康东路199号，电话：0574-88180000",
    UNNC,
  );
});

test("address and phone share one line", () => {
  check(
    `名称：宁波诺丁汉大学\n税号：1233000077647510XG\n开户行：中国银行宁波分行\n账号：376658330575\n地址：宁波市泰康东路199号  电话：0574-88180000`,
    UNNC,
  );
});

test("compound labels: 地址、电话 / 开户行及账号", () => {
  check(
    `名称：宁波诺丁汉大学\n税号：1233000077647510XG\n地址、电话：宁波市泰康东路199号，0574-88180000\n开户行及账号：中国银行宁波分行 376658330575`,
    UNNC,
  );
  check(
    `名称：宁波诺丁汉大学\n开户银行及银行账号：中国银行宁波分行 376658330575\n地址电话：宁波市泰康东路199号0574-88180000\n纳税人识别号/统一社会信用代码：1233000077647510XG`,
    UNNC,
  );
  check(
    `户名：宁波诺丁汉大学\n开户行：中国银行宁波分行\n账号：376658330575\n税号：1233000077647510XG\n电话：0574-88180000`,
    { ...UNNC, address: "" },
  );
  check(
    "名称：宁波诺丁汉大学\n电话：0574-88180000（地址：宁波市泰康东路199号）",
    {
      phone: UNNC.phone,
      address: UNNC.address,
    },
  );
});

test("bank name on the account line, and the other way round", () => {
  check("账号：中国银行宁波分行 376658330575", {
    bankName: "中国银行宁波分行",
    bankAccount: "376658330575",
  });
  check("开户行：中国银行宁波分行 376658330575", {
    bankName: "中国银行宁波分行",
    bankAccount: "376658330575",
  });
  check("银行账号 376658330575 中国银行宁波分行", {
    bankName: "中国银行宁波分行",
    bankAccount: "376658330575",
  });
});

test("labels with a prefix and a note in brackets", () => {
  check(
    "购方名称：宁波诺丁汉大学\n购买方名称（全称）: 宁波诺丁汉大学\n纳税人名称：宁波诺丁汉大学\n开票名称（抬头）：宁波诺丁汉大学\n税号：1233000077647510XG",
    { title: "宁波诺丁汉大学", taxId: UNNC.taxId },
  );
});

test("a prefixed label does not bite the end of the value before it", () => {
  check("名称：华为技术有限公司 统一社会信用代码：914403001922038216", {
    title: "华为技术有限公司",
    taxId: "914403001922038216",
  });
  check("开户行：中国银行宁波分行 账号：376658330575", {
    bankName: "中国银行宁波分行",
    bankAccount: "376658330575",
  });
  // a bank name with a space is not split into label + value
  check("开户行：中国银行 宁波分行", { bankName: "中国银行 宁波分行" });
  check("名称：中国银行宁波分行", { bankName: "", title: "中国银行宁波分行" });
});

test("unknown labels are dropped with their values", () => {
  check(
    "名称：某某公司（个体工商户）\n传真：0574-88818000\n税号：91330200MA2835C129\n邮箱：abc@example.com\n邮编：315100",
    {
      title: "某某公司（个体工商户）",
      taxId: "91330200MA2835C129",
      phone: "",
      address: "",
    },
  );
  check("税务登记号：330000000000001 名称：宁波某厂", {
    taxId: "330000000000001",
    title: "宁波某厂",
  });
});

test("prose around the data is ignored", () => {
  check(
    `您好，开票信息如下：
名称：宁波诺丁汉大学
税号：1233000077647510XG
地址：宁波市泰康东路199号
电话：0574-88180000
请核对，谢谢！`,
    {
      title: UNNC.title,
      taxId: UNNC.taxId,
      address: UNNC.address,
      phone: UNNC.phone,
    },
  );
  check(
    "以下是我们的开票信息，请查收\n宁波诺丁汉大学\n1233000077647510XG\n中国银行宁波分行\n376658330575\n宁波市泰康东路199号\n0574-88180000",
    UNNC,
  );
});

test("a pasted table", () => {
  check(
    `| 项目 | 内容 |
| --- | --- |
| 名称 | 宁波诺丁汉大学 |
| 纳税人识别号 | 1233000077647510XG |
| 地址 | 宁波市泰康东路199号 |
| 电话 | 0574-88180000 |`,
    {
      title: UNNC.title,
      taxId: UNNC.taxId,
      address: UNNC.address,
      phone: UNNC.phone,
    },
  );
  check("| 名称 | 宁波诺丁汉大学 | 税号 | 1233000077647510XG |", {
    title: UNNC.title,
    taxId: UNNC.taxId,
  });
});

test("labels in brackets or bold", () => {
  check(
    "【名称】宁波诺丁汉大学 【税号】1233000077647510XG 【电话】0574-88180000",
    {
      title: UNNC.title,
      taxId: UNNC.taxId,
      phone: UNNC.phone,
    },
  );
  check("[名称] 宁波诺丁汉大学 [地址] 宁波市泰康东路199号", {
    title: UNNC.title,
    address: UNNC.address,
  });
  check("**名称**：宁波诺丁汉大学\n**税号**：1233000077647510XG", {
    title: UNNC.title,
    taxId: UNNC.taxId,
  });
});

test("English labels", () => {
  check(
    "Name: University of Nottingham Ningbo China\nTax ID: 1233000077647510XG\nBank: Bank of China, Ningbo Branch\nAccount No: 376658330575\nAddress: No.199 Taikang East Road, Ningbo\nTel: 0574-88180000\nEmail: finance@example.com",
    {
      title: "University of Nottingham Ningbo China",
      taxId: UNNC.taxId,
      bankName: "Bank of China, Ningbo Branch",
      bankAccount: "376658330575",
      address: "No.199 Taikang East Road, Ningbo",
      phone: UNNC.phone,
    },
  );
  check("COMPANY NAME: Ningbo X Co., Ltd.   TAX NO.: 91330200MA2835C129", {
    title: "Ningbo X Co., Ltd.",
    taxId: "91330200MA2835C129",
  });
});

test("no labels at all — one line", () => {
  check(
    "宁波诺丁汉大学 1233000077647510XG 中国银行宁波分行 376658330575 宁波市泰康东路199号 0574-88180000",
    UNNC,
  );
  check(
    "宁波诺丁汉大学-1233000077647510XG-中国银行宁波分行-376658330575-宁波市泰康东路199号-0574-88180000",
    UNNC,
  );
});

test("no labels at all — one value per line, in any order", () => {
  check(
    "宁波市鄞州某某商贸有限公司\n91330212MA2835C129\n中国工商银行股份有限公司宁波鄞州支行\n3901 2100 0920 0123 456\n宁波市鄞州区中河街道天童南路1234号\n0574-88181234",
    SHOP,
  );
  check(
    "中国建设银行宁波分行\n宁波诺丁汉大学\n376658330575\n0574-88180000\n1233000077647510XG\n宁波市泰康东路199号",
    { ...UNNC, bankName: "中国建设银行宁波分行" },
  );
});

test("no labels — words of one value spread over several pieces", () => {
  check(
    "Bank of China Ningbo Branch\nUniversity of Nottingham Ningbo China\n376658330575\n1233000077647510XG\nNo. 199 Taikang East Road Ningbo\n0574-88180000",
    {
      bankName: "Bank of China Ningbo Branch",
      title: "University of Nottingham Ningbo China",
      address: "No. 199 Taikang East Road Ningbo",
    },
  );
  check(
    "宁波诺丁汉大学\n1233000077647510XG\n中国银行 宁波分行\n376658330575\n宁波市 泰康东路199号\n0574-88180000",
    UNNC,
  );
});

test("name without a keyword, when several unlabelled pieces are left", () => {
  check("阿里粑粑\n1233000077647510XG\n0574-88180000", {
    title: "阿里粑粑",
    phone: "0574-88180000",
  });
  check(
    "杭州某某网络科技有限公司\n1233000077647510XG\n0574-88180000\n开票信息请以本邮件为准",
    { title: "杭州某某网络科技有限公司" },
  );
});

test("phone shapes", () => {
  for (const p of [
    "0574-88180000",
    "057488180000",
    "0574 8818 0000",
    "（0574）88180000",
    "(0574)88180000",
    "+86 0574-88180000",
    "86-574-88180000",
    "0574-88180000-1234",
    "13800001234",
    "+86 138 0000 1234",
    "400-800-8888",
  ]) {
    const got = parseInvoiceTitle(`名称：宁波诺丁汉大学\n电话：${p}`);
    assert.equal(got.phone.replace(/\D/g, ""), p.replace(/\D/g, ""), p);
  }
  check("电话：13800001234 地址：宁波市泰康东路199号", {
    phone: "13800001234",
    address: UNNC.address,
  });
  check("地址：宁波市泰康东路199号 手机：13800001234", {
    address: UNNC.address,
    phone: "13800001234",
  });
  check("地址：宁波市泰康东路199号 0574-88180000", {
    address: UNNC.address,
    phone: UNNC.phone,
  });
});

test("tax id shapes", () => {
  check("名称：宁波某厂 税号：330000000000001", { taxId: "330000000000001" });
  check("名称：宁波诺丁汉大学1233000077647510XG", {
    title: UNNC.title,
    taxId: UNNC.taxId,
  });
  // 18 digits without a letter is a bank account when that is the label
  check("户名：宁波诺丁汉大学 账号：123456789012345678", {
    taxId: "",
    bankAccount: "123456789012345678",
  });
});

test("an 18-digit account is not mistaken for a tax id when labelled", () => {
  check("名称：某某公司\n银行账号：3100 1234 5678 9012 345", {
    taxId: "",
    bankAccount: "3100123456789012345",
  });
});

test("full-width digits and letters", () => {
  check(
    "名称：ＡＢＣ公司\n税号：１２３３００００７７６４７５１０ＸＧ\n账号：６２２２０２１００１００１２３４５６７",
    {
      title: "ABC公司",
      taxId: "1233000077647510XG",
      bankAccount: "6222021001001234567",
    },
  );
});

test("nothing to find", () => {
  const empty = {
    title: "",
    taxId: "",
    bankName: "",
    bankAccount: "",
    address: "",
    phone: "",
  };
  assert.deepEqual(parseInvoiceTitle(""), empty);
  assert.deepEqual(parseInvoiceTitle("  \n\n"), empty);
  assert.deepEqual(parseInvoiceTitle("开票信息如下：\n谢谢"), empty);
  assert.deepEqual(parseInvoiceTitle("只是一个名字"), {
    ...empty,
    title: "只是一个名字",
  });
});

test("the first value wins when a label appears twice", () => {
  check("名称：宁波诺丁汉大学\n名称：另一个名称", { title: UNNC.title });
});

test("kinds of organisation", () => {
  const names = [
    "宁波市鄞州某某商贸有限公司",
    "宁波诺丁汉大学",
    "北京大学人民医院",
    "某某（中国）会计师事务所有限公司",
    "中国科学院宁波材料技术与工程研究所",
    "宁波市鄞州区中河街道办事处",
    "中国通信服务浙江公司",
    "阿里粑粑",
  ];
  for (const n of names)
    check(`名称：${n}\n税号：1233000077647510XG`, {
      title: n,
      taxId: "1233000077647510XG",
    });
});
