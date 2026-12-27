/**
 * 第 78 批：整页横放的扫描件（真实尽调材料里的执行和解协议）原先 OCR 为空、材料显示“1 字”。
 * 认出的字太少时转 90° / 270° 各认一次，取最好的一版；正常方向认得出的不多花时间。
 */
import test from "node:test";
import assert from "node:assert/strict";
import { recognizeAnyOrientation, rotateBitmap, type OcrEngine } from "../src/index.ts";

const bmp = (w: number, h: number) => ({ width: w, height: h, data: Uint8Array.from({ length: w * h * 4 }, (_, i) => i % 251) });

test("rotateBitmap：转 90° 宽高互换、像素落到对的位置；转四次回到原样", () => {
  const b = bmp(3, 2);
  const r = rotateBitmap(b, 1);
  assert.deepEqual([r.width, r.height], [2, 3]);
  // 原图左上角 (0,0) 顺时针转 90° 后在右上角 (h-1, 0)
  assert.deepEqual([...r.data.slice((0 * 2 + 1) * 4, (0 * 2 + 1) * 4 + 4)], [...b.data.slice(0, 4)]);
  const back = rotateBitmap(rotateBitmap(rotateBitmap(r, 1), 1), 1);
  assert.deepEqual([...back.data], [...b.data]);
  assert.deepEqual([...rotateBitmap(rotateBitmap(b, 2), 2).data], [...b.data]);
});

test("横放页：原方向认不出字，转过来认得出 → 用转过来的一版并说明角度；正常页只认一次", async () => {
  let calls = 0;
  // 模拟引擎：只有竖版（高大于宽）才认得出字
  const engine: OcrEngine = { recognize: async (b) => { calls++; return b.height > b.width ? { text: "执行和解协议申请执行人启澜科技北京股份有限公司被执行人国禾汽车集团有限公司", lines: [], meanScore: 0.95 } : { text: "", lines: [], meanScore: 0 }; } };
  const r = await recognizeAnyOrientation(engine, bmp(8, 5));
  assert.ok(r.degrees === 90 || r.degrees === 270);
  assert.match(r.result.text, /执行和解协议/);
  assert.equal(calls, 3);
  calls = 0;
  const ok = await recognizeAnyOrientation(engine, bmp(5, 8));
  assert.equal(ok.degrees, 0);
  assert.equal(calls, 1);
});

test("空白页：转了也认不出 → 保留原方向的结果，不报角度", async () => {
  const engine: OcrEngine = { recognize: async () => ({ text: " ", lines: [], meanScore: 0 }) };
  const r = await recognizeAnyOrientation(engine, bmp(8, 5));
  assert.equal(r.degrees, 0);
});

test("倒置页（第 78 批盲评 T3：终审判决 29 页整页倒置）：原方向认出一串低置信度乱字 → 转 180° 认，用转正的一版", async () => {
  let calls = 0;
  // 模拟引擎：位图第一个像素是原图最后一个像素时（转了 180°）认得出；否则认出乱字、置信度 0.54
  const b = bmp(5, 8);
  const last = b.data[b.data.length - 4];
  const engine: OcrEngine = {
    recognize: async (x) => {
      calls++;
      return x.data[0] === last && x.width === 5 ? { text: "江苏省高级人民法院民事判决书（2022）苏民终555号驳回上诉维持原判", lines: [], meanScore: 0.97 } : { text: "齿骂学形国关近血过四经图粟驭共彭曰业工畏耿孔吉操但辽弯上群恐兵", lines: [], meanScore: 0.54 };
    },
  };
  const r = await recognizeAnyOrientation(engine, b);
  assert.equal(r.degrees, 180);
  assert.match(r.result.text, /苏民终555号/);
  assert.equal(calls, 2, "转正后置信度已高，不再试侧转");
});

test("正常页认出的字多、置信度够：只认一次；字多但置信度偏低也试旋转，转了不更好就保留原方向", async () => {
  let calls = 0;
  const good: OcrEngine = { recognize: async () => { calls++; return { text: "原告启澜科技北京股份有限公司诉被告国禾汽车集团有限公司技术服务合同纠纷一案", lines: [], meanScore: 0.92 }; } };
  assert.equal((await recognizeAnyOrientation(good, bmp(5, 8))).degrees, 0);
  assert.equal(calls, 1);
  calls = 0;
  const blurry: OcrEngine = { recognize: async () => { calls++; return { text: "原告启澜科技北京股份有限公司诉被告国禾汽车集团有限公司技术服务合同纠纷一案", lines: [], meanScore: 0.55 }; } };
  const r = await recognizeAnyOrientation(blurry, bmp(5, 8));
  assert.equal(r.degrees, 0);
  assert.equal(calls, 4);
});

test("整份倒置的扫描件：上一页转 180° 才认清，下一页先按 180° 认（复测：判决 3 页字少、倒着认的乱字置信度恰在 0.6，被当成正常页）", async () => {
  let calls = 0;
  const b = bmp(5, 8);
  const last = b.data[b.data.length - 4];
  const engine: OcrEngine = {
    recognize: async (x) => {
      calls++;
      return x.data[0] === last && x.width === 5 ? { text: "审判长柯芸芸审判员祁云舟审判员陆星野二〇二四年三月九日书记员沈岚", lines: [], meanScore: 0.93 } : { text: "齿骂学形国关近血过四经图粟驭共彭曰业工畏耿孔", lines: [], meanScore: 0.61 };
    },
  };
  assert.equal((await recognizeAnyOrientation(engine, b)).degrees, 180, "没有提示也转得过来（V57 重试门槛 0.8），只是要多认一次");
  assert.equal(calls, 2);
  calls = 0;
  const r = await recognizeAnyOrientation(engine, b, 180);
  assert.equal(r.degrees, 180);
  assert.match(r.result.text, /二〇二四年三月九日/);
  assert.equal(calls, 1, "按提示一次认清，不再试别的方向");
  // 提示错了（这一页其实是正的）：照原流程认，原方向更好就用原方向
  calls = 0;
  const upright: OcrEngine = { recognize: async (x) => { calls++; return x.data[0] === b.data[0] ? { text: "本件与原本核对无异书记员沈岚二〇二四年三月九日", lines: [], meanScore: 0.95 } : { text: "乱", lines: [], meanScore: 0.3 }; } };
  const u = await recognizeAnyOrientation(upright, b, 180);
  assert.equal(u.degrees, 0);
  assert.equal(calls, 2);
});

test("横放的银行流水（V57）：侧着认数字多、置信度也不低，但框大多是竖长的 → 照样转正，先试侧向", async () => {
  const seen: string[] = [];
  const side = Array.from({ length: 8 }, () => ({ text: "00", score: 0.9, box: { x: 0, y: 0, width: 10, height: 60 } }));
  const engine: OcrEngine = {
    recognize: async (x) => {
      seen.push(`${x.width}x${x.height}`);
      return x.width > x.height ? { text: "日期摘要借方发生额贷方发生额余额货款运费电费工资往来款", lines: [], meanScore: 0.97, upright: 1 } : { text: "0000 0183 4-2-20 000 00 1000", lines: side, meanScore: 0.88, upright: 0.1 };
    },
  };
  const r = await recognizeAnyOrientation(engine, bmp(5, 8));
  assert.equal(r.degrees, 270);
  assert.deepEqual(seen, ["5x8", "8x5"]);
});

test("横放、每行单独都认对了（V57 新抽样发现）：分数很高也要转正，否则行的先后是乱的；先往认得出的那个方向转", async () => {
  let calls = 0;
  const box = { x: 0, y: 0, width: 10, height: 60 };
  const engine: OcrEngine = {
    recognize: async (x) => {
      calls++;
      const text = "第三十九条公司下列对外担保行为须经股东大会审议通过";
      return x.width > x.height ? { text, lines: [], meanScore: 0.96, upright: 1 } : { text, lines: Array.from({ length: 8 }, () => ({ text: "x", score: 0.97, box })), meanScore: 0.97, upright: 0 };
    },
  };
  const r = await recognizeAnyOrientation(engine, bmp(5, 8));
  assert.equal(r.degrees, 270);
  assert.equal(calls, 2);
});
