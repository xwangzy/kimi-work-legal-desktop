/**
 * V56 批第三次：补收行政诉讼起诉期限解释（法释〔2026〕3号）、道路交通事故损害赔偿解释（2020 修正）与（二）（法释〔2026〕9号）共 3 部 49 条
 * （来源登记 official-text-collected-2026-12-v56c，2026-12-23 采集）；并用现有的合读提示（__合读:）登记三组关系：
 * 公司法规定（二）（四）（五）按 2018 年版公司法条号写的条 ↔ 现行公司法；行政诉讼法解释 ↔ 起诉期限解释；人身损害赔偿解释 ↔ 道路交通事故损害赔偿解释（二）。
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { openLawdb, type Lawdb } from "@zr-legal/lawdb";
import { CitationState } from "@zr-legal/domain";
import { citationsVerify, extractCitations } from "../src/tools/tools/citations.ts";
import { lawGetArticle } from "../src/tools/tools/law.ts";

const repo = (p: string) => fileURLToPath(new URL(`../../../${p}`, import.meta.url));
const pub = (JSON.parse(readFileSync(repo("content/keys/content-signing-dev.pub.json"), "utf8")) as { publicKeyPem: string }).publicKeyPem;
const AS_OF = "2026-12-23";
const LIMIT = "最高人民法院关于适用行政诉讼起诉期限若干问题的解释";
const TRAFFIC = "最高人民法院关于审理道路交通事故损害赔偿案件适用法律若干问题的解释";
const COMPANY = (n: string) => `最高人民法院关于适用《中华人民共和国公司法》若干问题的规定（${n}）`;
const withDb = (fn: (db: Lawdb) => void) => {
  const db = openLawdb(repo("content/lawdb/dist/lawdb.sqlite"), { expectedSignerPubPem: pub });
  try {
    fn(db);
  } finally {
    db.close();
  }
};
const art = (db: Lawdb, law: string, article: number, asOf = AS_OF) => lawGetArticle(db, { law, article, as_of: asOf }) as any;

test("V56 批第三次 3 部：law.get_article 取到官方文本与分段；超出条数拦截；施行前没有适用版本", () =>
  withDb((db) => {
    const samples: [string, number, string, number][] = [
      [LIMIT, 2, "从公民、法人或者其他组织知道或者应当知道行政行为的内容和实施主体之日起计算", 1],
      ["起诉期限解释", 4, "（三）参与社会治安综合治理中心、行政争议协调化解中心等矛盾纠纷多元化解机制解决行政争议", 8],
      ["法释〔2026〕3号", 11, "最高人民法院此前发布的相关司法解释与本解释不一致的，以本解释为准", 2],
      [TRAFFIC, 1, "（二）知道或者应当知道驾驶人无驾驶资格或者未取得相应驾驶资格的", 5],
      ["道路交通事故损害赔偿解释", 10, "确定侵权人承担连带责任或者按份责任", 1], // 其后的分部标题“二、关于赔偿范围的认定”不进条文
      ["道路交通事故损害赔偿解释（一）", 26, "本解释施行后尚未终审的案件，适用本解释", 1],
      ["道路交通事故损害赔偿解释（二）", 8, "相加后年赔偿总额以不超过上一年度城镇居民人均消费支出额为限", 1],
      [`${TRAFFIC}（二）`, 12, "本解释自2026年6月30日起施行", 2],
    ];
    for (const [law, no, needle, paras] of samples) {
      const r = art(db, law, no);
      assert.equal(r.found, true, `${law} 第 ${no} 条：${JSON.stringify(r)}`);
      assert.ok(r.text.includes(needle), `${law} 第 ${no} 条应含“${needle}”：${r.text}`);
      assert.equal(r.text.split("\n").length, paras, `${law} 第 ${no} 条的分段：${r.text}`);
      assert.doesNotMatch(r.text, /、关于(?:主体责任|赔偿范围|责任承担|诉讼程序|适用范围)/, "分部标题不进条文");
      assert.equal(r.source_license_id, "official-text-collected-2026-12-v56c");
    }
    const state = (t: string) => citationsVerify(db, { text: t, as_of: AS_OF }).verdicts[0]!.state;
    for (const t of [`《${LIMIT}》第十二条`, "《道路交通事故损害赔偿解释》第二十七条", "《道路交通事故损害赔偿解释（二）》第十三条"]) assert.equal(state(t), CitationState.intercepted, t);
    for (const t of [`《${LIMIT}》第七条第一款`, "《道路交通事故损害赔偿解释（二）》第七条"]) assert.notEqual(state(t), CitationState.intercepted, t);
    assert.equal(art(db, LIMIT, 1, "2026-04-30").found, false);
    assert.equal(art(db, `${TRAFFIC}（二）`, 1, "2026-06-29").found, false);
  }));

test("公司法规定（二）至（五）：引了公司法条号的每一条都带现行条号的合读提示，提示里的旧条号与条文一致、新条号与引文都在现行公司法里", () =>
  withDb((db) => {
    const cn = "[一二三四五六七八九十百零]+";
    const lawText = Array.from({ length: 266 }, (_, i) => art(db, "公司法", i + 1).text as string).join("\n");
    let hinted = 0;
    for (const [n, total] of [["二", 24], ["三", 28], ["四", 27], ["五", 6]] as const) {
      for (let i = 1; i <= total; i++) {
        const r = art(db, COMPANY(n), i);
        const old = [...(r.text as string).matchAll(new RegExp(`公司法第(${cn})条(?:第[一二三四五]款)?(?:[、和]第[一二三四五]款)*(?:(?:、|和|或者)第(${cn})条)?`, "g"))].flatMap((m) => [m[1]!, ...(m[2] ? [m[2]] : [])]);
        const hint: string = (r.read_with ?? []).join("\n");
        if (old.length > 0) assert.notEqual(hint, "", `规定（${n}）第 ${i} 条引了公司法条号，应带合读提示`);
        for (const o of old) assert.ok(hint.includes(`第${o}条`), `规定（${n}）第 ${i} 条的提示应写到旧条号第${o}条：${hint}`);
        if (!hint) continue;
        hinted++;
        assert.match(hint, /现行公司法（2023 年修订，2024-07-01 施行）.*第.+条.*以现行公司法为准.*法释〔2024〕7号/s);
        for (const q of hint.matchAll(/“([^”]+)”/g)) assert.ok(lawText.includes(q[1]!) || r.text.includes(q[1]!) || q[1] === "征求同意", `规定（${n}）第 ${i} 条提示里的引文不在原文里：${q[1]}`);
      }
    }
    assert.equal(hinted, 32);
    // 抽查对应关系：提示写的现行条号，条文内容确实是同一件事
    const pairs: [string, number, string, number, string][] = [
      ["二", 1, "第二百三十一条", 231, "可以请求人民法院解散公司"],
      ["二", 7, "第二百三十三条", 233, "指定有关人员组成清算组进行清算"],
      ["二", 11, "第二百三十五条", 235, "国家企业信用信息公示系统公告"],
      ["二", 18, "第二百三十二条", 232, "董事为公司清算义务人"],
      ["二", 22, "第四十七条", 47, "自公司成立之日起五年内缴足"],
      ["三", 13, "第一百八十条第一款和第二款", 180, "负有勤勉义务"],
      ["三", 13, "第五十一条", 51, "书面催缴书"],
      ["三", 23, "第五十五条", 55, "应当向股东签发出资证明书"],
      ["三", 23, "第五十六条", 56, "应当置备股东名册"],
      ["四", 4, "第二十六条第一款", 26, "仅有轻微瑕疵"],
      ["四", 5, "第五十九条第三款", 59, "可以不召开股东会会议"],
      ["四", 8, "第五十七条第二款", 57, "会计账簿、会计凭证有不正当目的"],
      ["四", 17, "第八十四条第二款", 84, "视为放弃优先购买权"],
      ["四", 22, "第八十五条", 85, "强制执行程序转让股东的股权"],
      ["四", 24, "第一百八十九条", 189, "以自己的名义直接向人民法院提起诉讼"],
      ["五", 1, "第二十二条", 22, "不得利用关联关系损害公司利益"],
      ["五", 3, "第七十一条", 71, "决议作出之日解任生效"],
      ["五", 4, "第二百一十二条", 212, "六个月内进行分配"],
    ];
    for (const [n, i, label, no, needle] of pairs) {
      assert.ok(art(db, COMPANY(n), i).read_with[0].includes(label), `规定（${n}）第 ${i} 条应提示${label}`);
      assert.ok(art(db, "公司法", no).text.includes(needle), `现行公司法第 ${no} 条应含“${needle}”`);
    }
    assert.equal(art(db, COMPANY("二"), 3).read_with, undefined, "与现行公司法没有冲突的条不带提示");
    const v = citationsVerify(db, { text: "《公司法解释（四）》第十七条", as_of: AS_OF }).verdicts[0]!;
    assert.ok(v.reasons.some((x) => x.startsWith("read_with:") && x.includes("第八十四条第二款")), JSON.stringify(v.reasons));
  }));

test("行政诉讼法解释第六十四至六十六条提示以起诉期限解释为准；人身损害赔偿解释第十二、十七条提示道路交通事故损害赔偿解释（二）", () =>
  withDb((db) => {
    for (const [no, target] of [[64, "第二条"], [65, "第二条"], [66, "第七条"]] as const) {
      const r = art(db, "行政诉讼法解释", no);
      assert.equal(r.read_with.length, 1);
      assert.match(r.read_with[0], /法释〔2026〕3号，2026-05-01 施行.*第十一条第二款.*以它为准/);
      assert.ok(r.read_with[0].includes(target));
    }
    assert.equal(art(db, "行政诉讼法解释", 59).read_with, undefined, "没有不一致的条不带提示");
    assert.match(art(db, "人身损害赔偿解释", 12).read_with[0], /法释〔2026〕9号.*第七条合读/);
    assert.match(art(db, "人身损害赔偿解释", 17).read_with[0], /法释〔2026〕9号.*第八条合读/);
  }));

test("V56 批第三次简称：不加书名号也提取，（二）不被认成前一部，道路交通事故不被认成人身损害赔偿解释", () => {
  const x = (t: string) => extractCitations(t).map((c) => [c.law, c.article]);
  assert.deepEqual(x("依据行政诉讼起诉期限解释第二条"), [[LIMIT, 2]]);
  assert.deepEqual(x("行政诉讼法起诉期限解释第七条"), [[LIMIT, 7]]);
  assert.deepEqual(x("道路交通事故损害赔偿解释第十三条"), [[TRAFFIC, 13]]);
  assert.deepEqual(x("道路交通事故损害赔偿解释（二）第八条"), [[`${TRAFFIC}（二）`, 8]]);
  assert.deepEqual(x("道路交通事故损害赔偿司法解释（二）第二条"), [[`${TRAFFIC}（二）`, 2]]);
  assert.deepEqual(x("道路交通事故人身损害赔偿解释第一条"), [[TRAFFIC, 1]]);
  assert.deepEqual(x("行政诉讼法解释第六十四条"), [["最高人民法院关于适用《中华人民共和国行政诉讼法》的解释", 64]]);
});
