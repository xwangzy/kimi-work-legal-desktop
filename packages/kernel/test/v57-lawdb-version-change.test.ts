/**
 * V57（D-700）：商标法 2026 年修订 2027-01-01 施行、条号全部重排。取条文时写明这一版用到哪天、之后在第几条；
 * 引用核验按时点认版本，2026 年底仍以 2019 年修正本为准，提到新版条号时说“尚未施行”而不是“已废止”。
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { openLawdb } from "@zr-legal/lawdb";
import { lawGetArticle } from "../src/tools/tools/law.ts";
import { citationsVerify } from "../src/tools/tools/citations.ts";

const repo = (p: string) => fileURLToPath(new URL(`../../../${p}`, import.meta.url));
const PUB = (JSON.parse(readFileSync(repo("content/keys/content-signing-dev.pub.json"), "utf8")) as { publicKeyPem: string }).publicKeyPem;
const db = openLawdb(repo("content/lawdb/dist/lawdb.sqlite"), { expectedSignerPubPem: PUB });

test("取 2019 年修正本的条文：写明施行到哪天、之后改在第几条；没登记对应条的只说条号可能不同", () => {
  const r = lawGetArticle(db, { law: "商标法", article: "第六十三条", as_of: "2026-12-24" });
  assert.equal(r.lsv_id, "lsv_trademark_2019");
  assert.match(r.version_change ?? "", /施行至 2027-01-01/);
  assert.match(r.version_change ?? "", /改在第 77 条/);
  assert.match(lawGetArticle(db, { law: "商标法", article: 1, as_of: "2026-12-24" }).version_change ?? "", /条号可能不同/);
});

test("现行版本没有这个提示；新版施行当天起取新版", () => {
  assert.equal(lawGetArticle(db, { law: "民法典", article: 585, as_of: "2026-12-24" }).version_change, undefined);
  const r = lawGetArticle(db, { law: "商标法", article: 77, as_of: "2027-01-01" });
  assert.equal(r.lsv_id, "lsv_trademark_2026");
  assert.equal(r.version_change, undefined);
  assert.match(r.text ?? "", /赔偿数额/);
});

test("引用核验按时点：年底引新版条号、明年引旧版条号，都报改引并说清那是哪一版的条号", () => {
  const verdict = (article: string, as_of: string, topic_hint?: string) => citationsVerify(db, { text: `依照《商标法》${article}的规定`, as_of, ...(topic_hint ? { topic_hint } : {}) }).verdicts[0]!;
  assert.match(verdict("第七十七条", "2026-12-24").reasons.join(""), /共 73 条/, "2019 年修正本只有 73 条");
  const early = verdict("第七十二条", "2026-12-24", "侵犯注册商标专用权的行为");
  assert.match(early.suggestion ?? "", /第五十七条/);
  assert.match(early.historical_note ?? "", /尚未施行/);
  const late = verdict("第五十七条", "2027-01-05", "侵犯注册商标专用权的行为");
  assert.match(late.suggestion ?? "", /第七十二条/);
  assert.match(late.historical_note ?? "", /已修改/);
});
