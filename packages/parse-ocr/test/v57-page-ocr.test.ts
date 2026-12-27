/**
 * V57 扫描页识别：找字、画线表格、红墨黑墨、数字标点、关键字段校验。
 * 前半是不需要模型的算法用例；最后两条用真实模型认一页自己画的流水与盖章落款（模型缺失时跳过）。
 */
import test from "node:test";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { createCanvas, GlobalFonts, type SKRSContext2D } from "@napi-rs/canvas";
import {
  boxOf, components, despeckle, extractPdfText, findSeals, findTables, keyFieldIssues, layoutPage, ocrModelPathsIn, ocrModelsAvailable, PageOcrEngine, pageSkew, separateInks, splitAtRules, tidyFigures, unrollSeal,
} from "../src/index.ts";

const W = 1240, H = 1754;
type Draw = (x: SKRSContext2D) => void;
const paint = (fn: Draw, w = W, h = H): { width: number; height: number; data: Uint8Array } => {
  const c = createCanvas(w, h), x = c.getContext("2d");
  x.fillStyle = "#fff";
  x.fillRect(0, 0, w, h);
  x.fillStyle = "#111";
  x.strokeStyle = "#222";
  x.lineWidth = 2;
  fn(x);
  return { width: w, height: h, data: new Uint8Array(x.getImageData(0, 0, w, h).data.buffer) };
};
const grayOf = (b: { data: Uint8Array }): Uint8Array => Uint8Array.from({ length: b.data.length / 4 }, (_, i) => b.data[i * 4]!);
const line = (x: SKRSContext2D, x0: number, y0: number, x1: number, y1: number): void => { x.beginPath(); x.moveTo(x0, y0); x.lineTo(x1, y1); x.stroke(); };
const grid = (x: SKRSContext2D, xs: number[], ys: number[]): void => {
  for (const y of ys) line(x, xs[0]!, y, xs.at(-1)!, y);
  for (const v of xs) line(x, v, ys[0]!, v, ys.at(-1)!);
};
const at = (x: number, y: number, text: string, w = 80) => ({ text, score: 0.99, box: { x, y, width: w, height: 24 } });

test("找字：连成块、按面积周长外扩；几行同向倾斜时算出整页歪斜，框取摆正后的坐标", () => {
  const w = 400, h = 200, prob = new Float32Array(w * h);
  const slope = 0.02;
  for (const y0 of [40, 90, 140]) for (let x = 30; x < 330; x++) for (let d = 0; d < 12; d++) prob[Math.round(y0 + d + slope * x) * w + x] = 0.9;
  const cs = components(prob, w, h, 0.2);
  assert.equal(cs.length, 3);
  const skew = pageSkew(cs);
  assert.ok(Math.abs(skew - Math.atan(slope)) < 0.002, String(skew));
  const flat = boxOf(cs[0]!, w, 0, 0), straight = boxOf(cs[0]!, w, skew, 0);
  assert.ok(flat.height > 16 && straight.height < 14.5, `${flat.height} ${straight.height}`);
  // 外扩：300×12 的块按 1.4 倍，每边约 8 像素
  const grown = boxOf(cs[0]!, w, skew, 1.4);
  assert.ok(grown.height - straight.height > 12 && grown.height - straight.height < 20);
  assert.equal(pageSkew(cs.slice(0, 2)), 0, "不足三行不判歪斜");
});

test("画线表格：借方空着、贷方有数时空格子留着位置；一格两行并成一格；合并单元格只写一次", () => {
  const xs = [100, 300, 560, 760, 960], ys = [200, 260, 340, 400];
  const g = grayOf(paint((x) => {
    grid(x, xs, ys);
    // 末行“合计”横跨前两格：抹掉中间那段竖线
    x.fillStyle = "#fff";
    x.fillRect(290, 344, 20, 52);
  }));
  const [t, ...rest] = findTables(g, W, H);
  assert.equal(rest.length, 0);
  assert.deepEqual([t!.rows, t!.cols, t!.cells.length], [3, 4, 11]);
  const rows = layoutPage([
    at(110, 215, "日期"), at(310, 215, "对方户名"), at(570, 215, "借方"), at(770, 215, "贷方"),
    at(110, 285, "2025-09-01", 120), at(310, 268, "云州禾丰包装材料", 200), at(310, 304, "有限公司", 100), at(770, 285, "1,742.10", 100),
    at(110, 355, "合计"), at(770, 355, "1,742.10", 100),
    at(100, 120, "交易明细"), at(100, 500, "制表人：陆星野", 200),
  ], [t!]);
  assert.deepEqual(rows.map((r) => r.text), ["交易明细", "| 日期 | 对方户名 | 借方 | 贷方 |", "| 2025-09-01 | 云州禾丰包装材料有限公司 |  | 1,742.10 |", "| 合计 |  |  | 1,742.10 |", "制表人：陆星野"]);
  // 每一段文字在整行里的起点要对：认不准的字靠它定位
  for (const r of rows) r.items.forEach((it, k) => assert.equal(r.text.slice(r.offsets[k]!, r.offsets[k]! + it.text.length), it.text));
});

test("不是表格的不当表格：下划线、单独一个大框（证书花边）、正文里的横笔；左右不封口的账册照样算表", () => {
  assert.equal(findTables(grayOf(paint((x) => { line(x, 100, 300, 900, 300); line(x, 100, 400, 900, 400); })), W, H).length, 0);
  assert.equal(findTables(grayOf(paint((x) => { grid(x, [60, 1180], [60, 1700]); })), W, H).length, 0);
  assert.equal(findTables(grayOf(paint((x) => { grid(x, [60, 1180], [60, 200, 1700]); })), W, H).length, 0);
  const open = findTables(grayOf(paint((x) => {
    for (const y of [200, 260, 320]) line(x, 100, y, 960, y);
    for (const v of [300, 700]) line(x, v, 200, v, 320);
  })), W, H);
  assert.deepEqual([open[0]!.rows, open[0]!.cols], [2, 3]);
});

test("行矮的表：字的竖笔几乎顶满一行，不当竖线（一张股东表曾被切成十五列）；真的只有一行高的格线照样认", () => {
  const xs = [100, 360, 560, 960], ys = [200, 230, 260, 290, 320];
  const [t] = findTables(grayOf(paint((x) => {
    grid(x, xs, ys);
    // 第二、三行里各有几笔竖笔，两旁都有别的笔画
    for (const y of [232, 262]) for (const cx of [200, 640]) for (const dx of [0, 8, 16]) x.fillRect(cx + dx, y + 1, 3, 25);
    // 末行多一条只有一行高的真格线
    line(x, 760, 290, 760, 320);
  })), W, H);
  assert.deepEqual([t!.rows, t!.cols, t!.cells.length], [4, 4, 13]);
});

test("跨页的表：上一页接下来的没有顶边、转到下一页的没有底边，照样成行；通到纸边的扫描竖条纹不算", () => {
  const xs = [100, 300, 560, 960];
  const [t] = findTables(grayOf(paint((x) => {
    for (const y of [260, 320, 380]) line(x, 100, y, 960, y);
    for (const v of xs) line(x, v, 160, v, 470);
  })), W, H);
  assert.deepEqual([t!.rows, t!.cols], [4, 3]);
  assert.ok(Math.abs(t!.y0 - 160) < 6 && Math.abs(t!.y1 - 470) < 6);
  assert.equal(findTables(grayOf(paint((x) => {
    for (const v of [500, 900]) line(x, v, 0, v, H);
    for (const y of [900, 960]) line(x, 500, y, 900, y);
  })), W, H).length, 0);
});

test("检测框跨过竖线：从线那里切开；切剩的窄边不要；不在表里的框不动", () => {
  const [t] = findTables(grayOf(paint((x) => grid(x, [100, 300, 560, 960], [200, 260, 320]))), W, H);
  const cut = splitAtRules({ x: 120, y: 215, width: 400, height: 28 }, [t!]);
  assert.equal(cut.length, 2);
  assert.ok(Math.abs(cut[0]!.x + cut[0]!.width - 300) < 6 && Math.abs(cut[1]!.x - 300) < 6);
  assert.equal(splitAtRules({ x: 296, y: 215, width: 200, height: 28 }, [t!]).length, 1);
  assert.equal(splitAtRules({ x: 120, y: 600, width: 400, height: 28 }, [t!]).length, 1);
});

const seal = (x: SKRSContext2D, cx: number, cy: number, r: number): void => {
  x.save();
  x.globalCompositeOperation = "multiply";
  x.strokeStyle = x.fillStyle = "#d3202a";
  x.lineWidth = 6;
  x.beginPath();
  x.arc(cx, cy, r, 0, Math.PI * 2);
  x.stroke();
  x.fillRect(cx - 20, cy - 20, 40, 40);
  x.restore();
};

test("红墨与黑墨分开：章几乎从黑墨图里消失、压在下面的字还在；圆章的圆心半径找得准；没有红色时不建红墨图", () => {
  const b = paint((x) => { x.fillRect(500, 900, 200, 10); seal(x, 600, 900, 130); });
  const inks = separateInks(b);
  assert.ok(inks.black[905 * W + 530]! < 60, "字还在");
  assert.ok(inks.black[770 * W + 600]! > 230, "章的圈几乎看不见");
  const found = findSeals(inks.red!, W, H);
  assert.equal(found.length, 1);
  assert.ok(Math.hypot(found[0]!.cx - 600, found[0]!.cy - 900) < 6 && Math.abs(found[0]!.r - 132) < 6, JSON.stringify(found[0]));
  const strip = unrollSeal(inks.red!, W, H, found[0]!);
  assert.equal(strip.height, 48);
  assert.ok(Math.min(...strip.gray) > 200, "圈与中间的星都不在展开的那一圈里");
  assert.equal(separateInks(paint((x) => x.fillRect(100, 100, 300, 40))).red, null);
  // 红线、红字不是章
  assert.equal(findSeals(separateInks(paint((x) => { x.fillStyle = "#d3202a"; x.fillRect(100, 300, 900, 8); x.fillRect(300, 100, 500, 60); })).red!, W, H).length, 0);
});

test("麻点：老复印件的孤立黑点淡掉；干净的页原样返回", () => {
  const clean = new Uint8Array(200 * 200).fill(250);
  assert.equal(despeckle(clean, 200, 200), clean);
  const dirty = Uint8Array.from(clean);
  for (let i = 0; i < 80; i++) dirty[(5 + 2 * (i % 90)) * 200 + 7 + ((i * 37) % 180)] = 20;
  const out = despeckle(dirty, 200, 200);
  assert.ok(Math.min(...out) > 150);
});

test("数字里的标点按写法还原：千分位与小数点、日期短横、千分号；数字一个不改，两可的不动", () => {
  const t = (s: string): string => tidyFigures([...s].map((c) => ({ c, p: 0.9 }))).map((c) => c.c).join("");
  assert.equal(t("余额1.286,400.00元"), "余额1,286,400.00元");
  assert.equal(t("12, 329. 93"), "12,329.93");
  assert.equal(t("2025~11-04至2025-12—31"), "2025-11-04至2025-12-31");
  assert.equal(t("每日按2%o支付"), "每日按2‰支付");
  for (const s of ["预付款405.000元", "单价1.250元/股", "3205 0194 6600", "占50%，其余50%", "1,350,000.00", "192.168.100.200", "192.168.100.25", "10.120.200.11:8080"]) assert.equal(t(s), s);
  assert.equal(t("合计1.286.400.00元"), "合计1,286,400.00元", "句点全认错的金额照样还原");
});

test("关键字段：按日计的百分比高得离谱提示可能是千分号；表格里没写“身份证”的证号、没写“信用代码”的代码也校验", () => {
  const said = (t: string): string[] => keyFieldIssues(t).map((i) => `${i.text}：${i.issue.slice(0, 8)}`);
  assert.deepEqual(said("每逾期一日，应按未付金额的2%支付违约金"), ["2%：按日计的比例到了"]);
  assert.deepEqual(said("每逾期一日，按0.05%支付；年利率12%"), []);
  assert.deepEqual(said("| 温砚书 | 110105194912310021 | 50% |"), ["110105194912310021：身份证号校验位不"]);
  assert.deepEqual(said("| 云州禾丰 | 91350100M000100Y44 |"), ["91350100M000100Y44：统一社会信用代码"]);
  assert.deepEqual(said("| 云州禾丰 | 91350100M000100Y43 |"), []);
  assert.deepEqual(said("银行账号 110105194912310021"), []);
});

test("PDF 文字层用预置中文编码（GBK-EUC-H）、文件里没带对照表：照样读得出", async () => {
  const objs = [
    "<</Type/Catalog/Pages 2 0 R>>",
    "<</Type/Pages/Kids[3 0 R]/Count 1>>",
    "<</Type/Page/Parent 2 0 R/MediaBox[0 0 595 842]/Contents 4 0 R/Resources<</Font<</F1 5 0 R>>>>>>",
    // “借款合同”的 GBK 编码
    "<</Length 46>>\nstream\nBT /F1 24 Tf 72 700 Td <BDE8BFEEBACFCDAC> Tj ET\nendstream",
    "<</Type/Font/Subtype/Type0/BaseFont/SimSun/Encoding/GBK-EUC-H/DescendantFonts[6 0 R]>>",
    "<</Type/Font/Subtype/CIDFontType0/BaseFont/SimSun/CIDSystemInfo<</Registry(Adobe)/Ordering(GB1)/Supplement 2>>/FontDescriptor 7 0 R/DW 1000>>",
    "<</Type/FontDescriptor/FontName/SimSun/Flags 6/FontBBox[0 -200 1000 900]/ItalicAngle 0/Ascent 859/Descent -141/CapHeight 700/StemV 80>>",
  ];
  let body = "%PDF-1.4\n";
  const at0 = objs.map((o, i) => { const p = body.length; body += `${i + 1} 0 obj\n${o}\nendobj\n`; return p; });
  const xref = body.length;
  body += `xref\n0 8\n0000000000 65535 f \n${at0.map((p) => `${String(p).padStart(10, "0")} 00000 n \n`).join("")}trailer\n<</Size 8/Root 1 0 R>>\nstartxref\n${xref}\n%%EOF\n`;
  assert.equal((await extractPdfText(Buffer.from(body, "latin1"))).pages[0]!.text, "借款合同");
});

const paths = ocrModelPathsIn(fileURLToPath(new URL("../../../content/ocr-models", import.meta.url)));
const FONT = ["/System/Library/Fonts/Supplemental/Songti.ttc", "C:\\Windows\\Fonts\\simsun.ttc", "/usr/share/fonts/opentype/noto/NotoSerifCJK-Regular.ttc"].find((p) => existsSync(p));
const skip = !ocrModelsAvailable(paths) ? "模型缺失（npm run fetch:ocr-models）" : !FONT ? "没有中文字体" : false;

test("真实模型：略歪的银行流水，借贷两栏分得清、金额一字不差", { skip, timeout: 120_000 }, async () => {
  GlobalFonts.registerFromPath(FONT!, "V57Song");
  const xs = [80, 260, 560, 780, 1000, 1180], data = [["日期", "对方户名", "借方", "贷方", "余额"], ["2025-09-01", "苏州石林物流有限公司", "12,329.93", "", "2,307,818.69"], ["2025-09-04", "云州禾丰包装材料", "", "33,505.59", "2,341,324.28"], ["2025-10-16", "望江精密铸造厂", "54,681.25", "", "2,286,643.03"]];
  const b = paint((x) => {
    x.translate(W / 2, H / 2);
    x.rotate(0.02);
    x.translate(-W / 2, -H / 2);
    grid(x, xs, [200, 260, 320, 380, 440]);
    x.font = '26px "V57Song"';
    data.forEach((r, i) => r.forEach((c, k) => x.fillText(c, xs[k]! + 10, 240 + i * 60)));
  });
  const e = new PageOcrEngine(paths);
  const r = await e.recognize(b);
  await e.close();
  assert.deepEqual(r.text.replaceAll("（", "(").split("\n"), data.map((d) => `| ${d.join(" | ")} |`));
});

test("真实模型：公章压着落款日期，日期照认，章上绕圈的单位名单独写明", { skip, timeout: 120_000 }, async () => {
  GlobalFonts.registerFromPath(FONT!, "V57Song");
  const name = [..."云州禾丰包装材料有限公司"], cx = 700, cy = 900, r = 150;
  const b = paint((x) => {
    x.font = '34px "V57Song"';
    x.fillText("甲方（盖章）：云州禾丰包装材料有限公司", 200, 840);
    x.fillText("签订日期：2025年9月12日", 400, 912);
    x.fillText("本合同一式两份，双方各执一份。", 200, 700);
    seal(x, cx, cy, r);
    x.globalCompositeOperation = "multiply";
    x.fillStyle = "#d3202a";
    x.font = 'bold 34px "V57Song"';
    name.forEach((c, i) => {
      const t = -Math.PI / 2 - Math.PI * 0.8 + (Math.PI * 1.6 * i) / (name.length - 1);
      x.save();
      x.translate(cx + Math.cos(t) * r * 0.76, cy + Math.sin(t) * r * 0.76);
      x.rotate(t + Math.PI / 2);
      x.fillText(c, -17, 12);
      x.restore();
    });
  });
  const e = new PageOcrEngine(paths);
  const out = await e.recognize(b);
  await e.close();
  const flat = out.text.replace(/\s/g, "");
  assert.match(flat, /签订日期：2025年9月12日/);
  assert.match(flat, /【印章：云州禾丰包装材料有限公司】/);
  // 认不准的字按整页文本定位：章里的字也要落在对的位置
  for (const u of out.uncertain ?? []) assert.equal(out.text.slice(u.start, u.end), u.text);
});
