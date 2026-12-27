/**
 * 法规库包（方案 v5.0 第 4 篇 §9、第 5 篇 §2）：签名验签拒载、名称归一、时点取版本、
 * 条号迁移、Source Registry 动作强制、增量包 apply 与 base 校验、重复构建确定性。
 * 依赖 content/lawdb/dist 产物与 test-fixtures 夹具（npm test 的 pretest 会先行构建）。
 * 随包法规库不含夹具的演绎文本（v9.4 第 19 批 S-07）；条号迁移用夹具（随包种子 + 夹具演绎的《律师法》“2026 修正本”）测。
 * V23（2026-11-20）：随包种子已含真实的《律师法》2026 修正本（只收第四十一条）与 38→41 迁移，夹具同 lsv_id 版本覆盖它。
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import Database from "better-sqlite3-multiple-ciphers";
import { copyFileSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { generateKeyPairSync } from "node:crypto";
import { sha256B64, signBytes } from "@zr-legal/keys";
import { computeContentSha256, normalizeLawName, openLawdb, versionAt, type LawdbManifest } from "../src/index.ts";

const repo = (p: string) => fileURLToPath(new URL(`../../../${p}`, import.meta.url));
const PUB = (JSON.parse(readFileSync(repo("content/keys/content-signing-dev.pub.json"), "utf8")) as { publicKeyPem: string }).publicKeyPem;
const BASE = repo("content/lawdb/dist/lawdb.sqlite");
const INCR = repo("content/lawdb/dist/incr/lawdb-incr-arbitration.sqlite");
const FIXTURE = repo("content/lawdb/test-fixtures/lawdb-renumber-demo.sqlite");

function manifestOf(file: string): LawdbManifest {
  return JSON.parse(readFileSync(file.replace(/\.sqlite$/, ".manifest.json"), "utf8")) as LawdbManifest;
}

/** 复制包文件对到临时目录（更新流程的可写副本形态）。 */
function copyPair(src: string): string {
  const dir = mkdtempSync(join(tmpdir(), "kwl-lawdb-test-"));
  const dst = join(dir, "copy.sqlite");
  copyFileSync(src, dst);
  copyFileSync(src.replace(/\.sqlite$/, ".manifest.json"), dst.replace(/\.sqlite$/, ".manifest.json"));
  return dst;
}

test("加载验签 ok：status 与签名内容一致、重复构建确定", () => {
  const db = openLawdb(BASE, { expectedSignerPubPem: PUB });
  const st = db.status();
  assert.equal(st.signature_valid, true);
  // 第 34 批：9 部 137 条官方发布文本入库（《律师法》第三十八条仍为演示种子）；V10 第 36 批：9 部扩为全文、另收 6 部与 3 部司法解释全文（劳动争议解释（一）第三十二条不入库）；V13 第 38 批：再收专利法、反垄断法、劳动合同法实施条例、反不正当竞争法（2025 修订）、数据安全法 5 部 286 条；V16 第 41 批：第五批 12 部，补收诉讼费用交纳办法 56 条
  // V32（2026-11-22）：+ 数据出境三部规章（47 条）、个人信息出境认证办法（19 条）全文；+ 法规目录《网络数据安全管理条例》（只登记 64 条、无正文）
  // V32 追加：+ 九民纪要 130 条、法释〔2014〕8号 7 条
  // V32 第三次追加：+ 财产保全规定（2016 原文本 + 2020 修正本，各 29 条）、技术合同解释 2020 修正本 47 条
  // 第 78 批：+ 首发管理办法（2020 修正本）、创业板与科创板首发注册办法（试行，2023-02-17 废止）、涉密信息系统集成资质管理办法共 4 部 269 条
  // V56 批：+ 行政诉讼法、行政诉讼法解释、工伤保险条例、女职工劳动保护特别规定、医疗期规定、工资支付暂行规定、最低工资规定、确立劳动关系通知共 8 部 398 条
  // V56 批第二次（2026-12-23）：+ 人身损害赔偿解释、精神损害赔偿责任解释、公司法规定（二）（四）（五）、消费者权益保护法共 6 部 150 条
  // V56 批第三次（同日）：+ 行政诉讼起诉期限解释、道路交通事故损害赔偿解释（2020 修正）与（二）共 3 部 49 条
  // V57 批（2026-12-24）：+ 商标法两版（2019 修正、2026 修订）、行政处罚法、行政复议法及其实施条例、行政强制法、产品质量法、建设工程施工合同解释（二）、
  // 生成式人工智能、算法推荐、深度合成、人脸识别、内容标识五部，共 12 部 13 个版本 699 条
  // 同日第二次：+ 企业破产法与执行类七部，共 8 部 318 条
  // 同日第三次：+ 广告法、绝对化用语执法指南、市场监管处罚程序与听证、电子商务法、网络安全法（2025 修正）、互联网广告、价格法、食品安全法、网络交易，共 10 部 668 条
  // 同日第五次：+ 破产法规定、保险法与解释、民法典各编解释、证券法等 31 部 1,372 条；第六次：+ 会计法、税收征收管理法、特许经营两部办法 4 部 178 条
  assert.equal(st.laws_count, 174); // V57 第九次 + 涉彩礼、医疗损害、物业、区分所有权、食品药品、道路交通安全法、交强险、个税、建筑法 12 部 411 条，道路运输条例换 2026 年文本；V57 第八次 + 延迟退休决定与办法、农民工工资支付条例、经济性裁减人员规定、拒执罪解释、善意文明执行意见 6 部 128 条
  // V23（2026-11-20）：+《律师法》2026 修正本、+ 劳动争议解释（一）第三十二条；V32：+ 上述 9 部共 10 个版本
  assert.equal(st.versions_count, 181);
  // V32：《律师法》两版换成国家法律法规数据库官方 Word 全文（60 + 65 条）
  assert.equal(st.articles_count, 10914);
  assert.match(st.package_version, /^g0\./);
  // 覆盖说明按来源登记动态生成——V32 起演示种子与依据决定推定的条文全部替换；只收了部分条文的版本只剩法规目录那一条
  assert.deepEqual(
    st.source_breakdown.map((b) => [b.reliability, b.laws, b.articles]),
    [
      // 财产保全规定 2020 修正本原先按修改决定合成，V57 换成官网所附全文，“推定”一档没有了
      ["official_text_collected", 173, 10914],
      ["official_metadata_only", 1, 0],
    ],
  );
  assert.equal(st.source_breakdown[0]!.collected_until, "2026-12-26"); // V57 批采集日
  assert.equal(st.partial_versions, 1);
  assert.match(st.source_coverage_note, /173 部（10914 条）按官方发布文本采集并与第二官方来源比对（采集截至 2026-12-26）.*1 部（0 条）只登记了目录信息/);
  assert.match(st.source_coverage_note, /1 个版本只收了部分条文/);
  assert.doesNotMatch(st.source_coverage_note, /演示数据/);
  assert.doesNotMatch(st.source_coverage_note, /G0 演示种子/);
  db.close();
  // content hash 重算 = manifest 声明（确定性：同源同 hash；package_meta 的 built_at 不进签名）
  const raw = new Database(BASE, { readonly: true });
  assert.equal(computeContentSha256(raw), manifestOf(BASE).content_sha256);
  raw.close();
});

test("篡改内容一行 → 哈希不符拒载；错签名公钥 → 拒载；manifest 被改 → 拒载", () => {
  const tampered = copyPair(BASE);
  const raw = new Database(tampered);
  raw.prepare(`UPDATE articles SET text = text || '（篡改）' WHERE lsv_id = 'lsv_lawyers_2017' AND article_no = 38`).run();
  raw.close();
  assert.throws(() => openLawdb(tampered, { expectedSignerPubPem: PUB }), (e: any) => e.code === "lawdb_invalid" && /内容哈希/.test(e.message));

  const other = generateKeyPairSync("ed25519");
  const wrongPub = other.publicKey.export({ format: "pem", type: "spki" }).toString();
  assert.throws(() => openLawdb(BASE, { expectedSignerPubPem: wrongPub }), (e: any) => e.code === "lawdb_invalid" && /指纹/.test(e.message));

  const badManifest = copyPair(BASE);
  const m = manifestOf(badManifest);
  m.package_version = "g0.forged-version";
  writeFileSync(badManifest.replace(/\.sqlite$/, ".manifest.json"), JSON.stringify(m));
  // package_version 不在签名内容内（可改），但内容哈希与签名仍须一致——此处把哈希也伪造掉应被验签拦下
  m.content_sha256 = "forged";
  writeFileSync(badManifest.replace(/\.sqlite$/, ".manifest.json"), JSON.stringify(m));
  assert.throws(() => openLawdb(badManifest, { expectedSignerPubPem: PUB }), (e: any) => e.code === "lawdb_invalid");
});

test("名称归一：书名号/空白/全半角不敏感", () => {
  assert.equal(normalizeLawName("《律师法》"), normalizeLawName("律师法"));
  const db = openLawdb(BASE, { expectedSignerPubPem: PUB });
  for (const q of ["律师法", "《律师法》", " 律师 法 ", "中华人民共和国律师法", "《中华人民共和国律师法》"]) {
    // V23：随包《律师法》有 2017 修正本与 2026 修正本两个版本
    assert.equal(db.findLawVersions(q).length, 2, `「${q}」应命中 2 个版本`);
  }
  assert.equal(db.findLawVersions("不存在的法").length, 0);
  db.close();
});

test("S-07 随包法规库不含夹具的演绎文本；V23：《律师法》2017 修正本已被 2026 修正本取代（2026-09-01 施行），38→41 条号迁移，第四十一条正文同原第三十八条", () => {
  const db = openLawdb(BASE, { expectedSignerPubPem: PUB });
  const rows = db.findLawVersions("律师法");
  assert.deepEqual(rows.map((r) => [r.lsv_id, r.effectiveness, r.superseded, r.total_articles]), [
    ["lsv_lawyers_2017", "amended", "2026-09-01", 60],
    ["lsv_lawyers_2026", "valid", null, 65],
  ]);
  assert.equal(versionAt(rows, "2026-08-31")!.lsv_id, "lsv_lawyers_2017");
  assert.equal(versionAt(rows, "2026-10-01")!.lsv_id, "lsv_lawyers_2026");
  assert.deepEqual(db.getRenumbering("law_lawyers", "lsv_lawyers_2017", "lsv_lawyers_2026", "保密义务").map((r) => [r.from_article, r.to_article]), [[38, 41]]);
  // 修改决定未改原第三十八条：第四十一条正文 = 2017 修正本第三十八条（2012 年修改后的文字，不是夹具里的旧文）
  assert.equal(db.getArticle("lsv_lawyers_2026", 41), db.getArticle("lsv_lawyers_2017", 38));
  assert.match(db.getArticle("lsv_lawyers_2026", 41)!, /不愿泄露的有关情况和信息.*准备或者正在实施危害国家安全、公共安全以及严重危害他人人身安全的犯罪事实和信息除外/s);
  // V32：2026 修正本换成国家法律法规数据库官方 Word 全文（65 条），与“2017 修正本 + 修改决定”逐条对照过
  assert.match(db.getArticle("lsv_lawyers_2026", 62)!, /粤港澳大湾区律师执业考试/);
  assert.equal(db.getArticle("lsv_lawyers_2026", 66), null);
  assert.equal(db.getSource(rows[1]!.source_license_id)?.reliability, "official_text_collected");
  assert.match(String(db.licenseNoteOf(rows[1]!.source_license_id)), /律师法 2017 修正本 60 条、2026 修正本 65 条取国家法律法规数据库官方 Word 文本/);
  db.close();
  const raw = new Database(BASE, { readonly: true });
  assert.equal((raw.prepare(`SELECT COUNT(*) AS c FROM renumbering`).get() as { c: number }).c, 77);
  assert.equal((raw.prepare(`SELECT COUNT(*) AS c FROM law_versions WHERE gazette_issue LIKE '%演绎%' OR (total_articles = 68 AND lsv_id LIKE 'lsv_lawyers%')`).get() as { c: number }).c, 0);
  assert.equal((raw.prepare(`SELECT COUNT(*) AS c FROM articles WHERE text LIKE '%演绎%'`).get() as { c: number }).c, 0);
  assert.equal((raw.prepare(`SELECT COUNT(*) AS c FROM source_registry WHERE citation_requirement LIKE '%演绎%'`).get() as { c: number }).c, 0);
  raw.close();
});

test("时点取版本（夹具）：2026-08-31→2017 版；2026-10-01→2026 版；条号迁移查询", () => {
  const db = openLawdb(FIXTURE, { expectedSignerPubPem: PUB, allowTestFixture: true });
  const rows = db.findLawVersions("律师法");
  assert.equal(versionAt(rows, "2026-08-31")!.lsv_id, "lsv_lawyers_2017");
  assert.equal(versionAt(rows, "2026-10-01")!.lsv_id, "lsv_lawyers_2026");
  assert.equal(versionAt(rows, "2010-01-01"), null);
  const rn = db.getRenumbering("law_lawyers", "lsv_lawyers_2017", "lsv_lawyers_2026", "保密义务");
  assert.deepEqual(rn.map((r) => [r.from_article, r.to_article]), [[38, 41]]);
  assert.equal(db.topicArticle("lsv_lawyers_2026", "保密义务"), 41);
  assert.equal(db.topicArticleInOtherVersion("law_lawyers", "lsv_lawyers_2026", "保密义务", 38)!.lsv_id, "lsv_lawyers_2017");
  // 正文覆盖渐进：2017 修正本已收全文（V32）；夹具里演绎的 2026 修正本只有第 41 条，第 1 条存在（total_articles 内）但未采集 → null
  assert.match(db.getArticle("lsv_lawyers_2017", 38)!, /保密/);
  assert.match(db.getArticle("lsv_lawyers_2017", 1)!, /为了完善律师制度/);
  assert.equal(db.getArticle("lsv_lawyers_2026", 1), null);
  db.close();
});

test("assertAction：允许/拒绝/过期/未登记", () => {
  const db = openLawdb(BASE, { expectedSignerPubPem: PUB });
  db.assertAction("official-gazette-selfbuilt", "export"); // 全动作
  db.assertAction("official-gazette-selfbuilt", "display");
  db.assertAction("seed-demo", "display");
  assert.throws(() => db.assertAction("seed-demo", "export"), (e: any) => e.code === "source_action_denied" && e.httpStatus === 403 && /seed-demo/.test(e.message));
  assert.throws(() => db.assertAction("seed-demo", "train"), (e: any) => e.code === "source_action_denied");
  assert.throws(() => db.assertAction("ghost-source", "display"), (e: any) => e.code === "source_action_denied" && /未.*登记/.test(e.message));
  db.close();

  // 过期：在可写副本上登记一个已到期来源后断言（只改副本，不动分发包）
  const copy = copyPair(BASE);
  const w = openLawdb(copy, { expectedSignerPubPem: PUB, writable: true });
  const raw = new Database(copy);
  raw
    .prepare(
      `INSERT OR REPLACE INTO source_registry (source_license_id, source_type, licensor, acquired_via, valid_until, allowed_actions_json, acquired_at)
       VALUES ('expired-demo','commercial','某数据商','试用合同','2020-01-01','["display","export"]','2019-01-01')`,
    )
    .run();
  raw.close();
  assert.throws(() => w.assertAction("expired-demo", "display"), (e: any) => e.code === "source_action_denied" && /到期/.test(e.message));
  w.close();
});

test("增量包：apply 后版本与新内容生效；base 不符拒绝；只读库拒绝；签名不符拒绝", () => {
  const baseVer = manifestOf(BASE).package_version;
  const incrVer = manifestOf(INCR).package_version;
  assert.notEqual(incrVer, baseVer);

  // 只读库拒绝
  const ro = openLawdb(BASE, { expectedSignerPubPem: PUB });
  assert.throws(() => ro.applyIncremental(INCR, { expectedSignerPubPem: PUB }), /只读/);
  ro.close();

  // 可写副本 apply 成功
  const copy = copyPair(BASE);
  const w = openLawdb(copy, { expectedSignerPubPem: PUB, writable: true });
  const r = w.applyIncremental(INCR, { expectedSignerPubPem: PUB });
  assert.deepEqual(r, { from_version: baseVer, to_version: incrVer });
  assert.equal(w.status().package_version, incrVer);
  // V10 第 36 批：随包种子已有仲裁法 2025 年修订本，增量补入被它取代的 2017 年修正本
  assert.equal(w.findLawVersions("仲裁法").length, 2);
  assert.match(w.getArticle("lsv_arbitration_2017", 4)!, /自愿/);

  // 再 apply 一次：base_version 已不匹配 → conflict 拒绝
  assert.throws(() => w.applyIncremental(INCR, { expectedSignerPubPem: PUB }), (e: any) => e.code === "conflict" && /base_version/.test(e.message));
  w.close();

  // 重开（只读）：apply 后的副本按新版本验签通过（sidecar 已更新为增量声明的合并哈希与版本）
  const check = openLawdb(copy, { expectedSignerPubPem: PUB });
  assert.equal(check.status().package_version, incrVer);
  check.close();
  const sidecar = manifestOf(copy);
  assert.equal(sidecar.kind, "full", "apply 后 sidecar 应为全量包形态");
  assert.equal(sidecar.package_version, incrVer);
  assert.equal(sidecar.content_sha256, manifestOf(INCR).content_sha256);

  // 签名被篡改的增量 manifest → 拒绝
  const badIncr = copyPair(INCR);
  const bm = manifestOf(badIncr);
  bm.content_sha256 = "forged-merged-hash";
  writeFileSync(badIncr.replace(/\.sqlite$/, ".manifest.json"), JSON.stringify(bm));
  const copy2 = copyPair(BASE);
  const w2 = openLawdb(copy2, { expectedSignerPubPem: PUB, writable: true });
  assert.throws(() => w2.applyIncremental(badIncr, { expectedSignerPubPem: PUB }), (e: any) => e.code === "lawdb_invalid");
  w2.close();
});

test("增量伪造（dev 私钥真签名、声明的合并 hash 与真实合并结果不符）→ 抛错且事务回滚、原库零污染", () => {
  // 构造：真实增量内容 + 合法签名但 content_sha256 是伪造值（验签能过、合并校验必须失败）
  const devPriv = (JSON.parse(readFileSync(repo("content/keys/content-signing-dev.json"), "utf8")) as { privateKeyPem: string }).privateKeyPem;
  const badIncr = copyPair(INCR);
  const forged = manifestOf(badIncr);
  forged.content_sha256 = sha256B64("forged-merged-content");
  forged.signature = signBytes(devPriv, new TextEncoder().encode(forged.content_sha256));
  writeFileSync(badIncr.replace(/\.sqlite$/, ".manifest.json"), JSON.stringify(forged));

  const copy = copyPair(BASE);
  const before = manifestOf(copy).package_version;
  const w = openLawdb(copy, { expectedSignerPubPem: PUB, writable: true });
  assert.throws(() => w.applyIncremental(badIncr, { expectedSignerPubPem: PUB }), (e: any) => e.code === "lawdb_invalid" && /回滚/.test(e.message));
  w.close();

  // 回滚断言：逐表行数与关键内容未变、版本未变（用独立只读句柄复核文件真实状态）
  const raw = new Database(copy, { readonly: true });
  const n = (sql: string) => (raw.prepare(sql).get() as { c: number }).c;
  assert.equal(n(`SELECT COUNT(*) AS c FROM laws`), 174);
  assert.equal(n(`SELECT COUNT(*) AS c FROM law_versions`), 181);
  assert.equal(n(`SELECT COUNT(*) AS c FROM articles`), 10914);
  // V23：+《律师法》2026 修正本主题 2 个、合读提示 52 个；+ 38→41 迁移 2 组；+ 来源登记 amendment-decision-inferred-2026-11
  // V32：+ 数据出境两部规章与令第16号的合读提示 3 个、九民纪要每条一个“不是司法解释”提示 130 个；+ 来源登记 v32 两个
  assert.equal(n(`SELECT COUNT(*) AS c FROM article_topics`), 1580); // V57 第八次 + 55；V57 第七次 + 45；V57 第五次、第六次：+ 旧条号与合读提示 163 个；V57 第四次：+ 刑法罪名 482 个与修正提示 54 个、商业秘密规定与软件条例的旧条号提示 18 个、公司法 2018 年文本的主题与合读提示 18 个、批复的全文标记与民间借贷规定第一条合读 2 个；V57 第三次：+ 网络安全法旧条号、绝对化用语指南与处罚法、电商法第四十七条的合读提示 18 个；V57：+ 执行类规定的旧条号与合读提示 23 个；+ 商标法两版主题 44 个；V56：+ 公司法第 47、88、266 条合读 3 个；+ 确立劳动关系通知第三条与劳动合同法合读 1 个；第三次 + 公司法规定（二）（四）（五）30 个、行政诉讼法解释 3 个、人身损害赔偿解释 2 个
  assert.equal(n(`SELECT COUNT(*) AS c FROM renumbering`), 77);
  assert.equal(n(`SELECT COUNT(*) AS c FROM source_registry`), 25); // V57 批第八次 + 1；V57 批第七次 + 1；V57 批第五次、第六次各 + 1；V57 批第四次 + 1；V57 批第三次 + 1；V57 批 + 1；V56 批第四次 + 1；第 78 批 + official-text-collected-2026-12-b78；V55、V56 批各 + 1，V56 批第二次、第三次各 + 1
  // V10 第 36 批：随包种子已有仲裁法 2025 年修订本（law_arbitration 一行），增量补的 2017 年修正本不得残留
  assert.equal(n(`SELECT COUNT(*) AS c FROM laws WHERE law_id = 'law_arbitration'`), 1, "随包的仲裁法一行照旧");
  assert.equal(n(`SELECT COUNT(*) AS c FROM law_versions WHERE lsv_id = 'lsv_arbitration_2017'`), 0);
  assert.equal((raw.prepare(`SELECT value FROM package_meta WHERE key = 'package_version'`).get() as { value: string }).value, before);
  raw.close();
  // 原包仍可验签打开（sidecar 未被写坏）
  const check = openLawdb(copy, { expectedSignerPubPem: PUB });
  assert.equal(check.status().package_version, before);
  check.close();
});

test("测试夹具（复核 Q2-19）：缺省拒绝加载；去掉用途标记即验签失败；显式允许才可用；随包库不带用途标记", async () => {
  const { readFileSync, writeFileSync, copyFileSync, mkdtempSync } = await import("node:fs");
  const { tmpdir } = await import("node:os");
  const { join } = await import("node:path");
  assert.throws(() => openLawdb(FIXTURE, { expectedSignerPubPem: PUB }), /测试用的法规库夹具/);
  const ok = openLawdb(FIXTURE, { expectedSignerPubPem: PUB, allowTestFixture: true });
  ok.close();
  const dir = mkdtempSync(join(tmpdir(), "kwl-fixture-"));
  const f = join(dir, "lawdb.sqlite");
  copyFileSync(FIXTURE, f);
  const m = JSON.parse(readFileSync(FIXTURE.replace(/\.sqlite$/, ".manifest.json"), "utf8"));
  assert.equal(m.purpose, "test_fixture");
  delete m.purpose;
  writeFileSync(join(dir, "lawdb.manifest.json"), JSON.stringify(m));
  assert.throws(() => openLawdb(f, { expectedSignerPubPem: PUB }), /验签失败/, "去掉用途标记冒充正式包：签名对不上");
  const shipped = JSON.parse(readFileSync(repo("content/lawdb/dist/lawdb.manifest.json"), "utf8"));
  assert.equal(shipped.purpose, undefined);
});

test("V57 商标法按日期取版本：2026-12-31 及以前是 2019 年修正本，2027-01-01 起是 2026 年修订本；没给时点按今天，不把还没施行的条文当现行", () => {
  const db = openLawdb(BASE, { expectedSignerPubPem: PUB });
  const rows = db.findLawVersions("商标法");
  assert.equal(rows.length, 2);
  const at = (d: string, no: number) => db.getArticle(versionAt(rows, d)!.lsv_id, no)!;
  assert.equal(versionAt(rows, "2019-10-31"), null, "2019 年 10 月 31 日以前的版本没有收");
  assert.match(at("2026-12-31", 57), /^有下列行为之一的，均属侵犯注册商标专用权/);
  assert.match(at("2027-01-01", 72), /^有下列行为之一的，均属侵犯注册商标专用权/);
  assert.match(at("2027-01-01", 36), /自公告之日起二个月内/, "异议期由三个月改为二个月");
  assert.match(at("2026-12-31", 33), /自公告之日起三个月内/);
  const r = db.getRenumbering(rows[0]!.law_id, "lsv_trademark_2019", "lsv_trademark_2026", "侵权赔偿数额")[0]!;
  assert.deepEqual([r.from_article, r.to_article], [63, 77]);
  // 登记过的每一组：两头的条都在，且共有的字过半（防条号登错）
  for (const x of db.getRenumbering(rows[0]!.law_id, "lsv_trademark_2019", "lsv_trademark_2026")) {
    const a = db.getArticle(x.from_lsv_id, x.from_article)!;
    const b = db.getArticle(x.to_lsv_id, x.to_article)!;
    const two = (s: string) => new Set(Array.from({ length: s.length - 1 }, (_, i) => s.slice(i, i + 2)));
    const [p, q] = [two(a), two(b)];
    const hit = [...p].filter((g) => q.has(g)).length / Math.min(p.size, q.size);
    assert.ok(hit >= 0.4, `${x.topic}：第 ${x.from_article} 条与第 ${x.to_article} 条相同的字太少（${hit.toFixed(2)}）`);
  }
  const hits = (d?: string) => db.searchArticles("商标法 侵犯注册商标专用权 赔偿数额", 10, d).filter((h) => h.law_name.includes("商标法"));
  assert.ok(hits("2026-12-24").every((h) => h.lsv_id === "lsv_trademark_2019"));
  assert.ok(hits("2027-01-02").every((h) => h.lsv_id === "lsv_trademark_2026"));
  const d = new Date();
  const now = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  assert.deepEqual(hits(), hits(now), "不给时点等于按今天");
  db.close();
});

test("V57 行政处罚、复议、强制三部法与建工解释（二）、人工智能各办法：条数齐、期限条文与官方文本一致", () => {
  const db = openLawdb(BASE, { expectedSignerPubPem: PUB });
  const art = (law: string, no: number) => {
    const v = versionAt(db.findLawVersions(law), "2026-12-24");
    assert.ok(v, `${law} 在库`);
    return { v: v!, text: db.getArticle(v!.lsv_id, no)! };
  };
  assert.match(art("行政处罚法", 64).text, /当事人要求听证的，应当在行政机关告知后五日内提出/);
  assert.match(art("行政处罚法", 85).text, /“五日”“七日”的规定是指工作日/);
  assert.match(art("行政复议法", 20).text, /六十日内提出行政复议申请/);
  assert.match(art("行政复议法", 34).text, /十五日内，依法向人民法院提起行政诉讼/);
  assert.match(art("行政强制法", 25).text, /查封、扣押的期限不得超过三十日/);
  assert.match(art("行政强制法", 69).text, /十日以内期限的规定是指工作日/);
  assert.match(art("产品质量法", 41).text, /生产者能够证明有下列情形之一的，不承担赔偿责任/);
  assert.match(art("建工解释（二）", 21).text, /优先受偿权行使期限/);
  assert.match(art("生成式人工智能服务管理暂行办法", 17).text, /安全评估/);
  assert.match(art("互联网信息服务算法推荐管理规定", 24).text, /十个工作日内/);
  assert.match(art("互联网信息服务深度合成管理规定", 17).text, /显著标识/);
  assert.match(art("人脸识别技术应用安全管理办法", 15).text, /10万人/);
  assert.match(art("人工智能生成合成内容标识办法", 4).text, /显式标识/);
  for (const [law, n] of [["行政处罚法", 86], ["行政复议法", 90], ["行政复议法实施条例", 77], ["行政强制法", 71], ["产品质量法", 74], ["建工解释（二）", 23], ["生成式人工智能服务管理暂行办法", 24], ["算法推荐管理规定", 35], ["深度合成管理规定", 25], ["人脸识别技术应用安全管理办法", 20], ["人工智能生成合成内容标识办法", 14]] as const) {
    const { v } = art(law, 1);
    assert.equal(v.total_articles, n, law);
    for (let i = 1; i <= n; i++) assert.ok((db.getArticle(v.lsv_id, i) ?? "").length > 5, `${law} 第 ${i} 条有正文`);
  }
  // 解释（一）的合读提示写到解释（二）的条
  const one = versionAt(db.findLawVersions("建工解释（一）"), "2026-12-24")!;
  assert.match(db.articleNotes(one.lsv_id, 41).join(""), /第二十一条合读/);
  assert.doesNotMatch(db.articleNotes(one.lsv_id, 41).join(""), /未收录/);
  db.close();
});

test("V57 批第三次 10 部（广告、市场监管处罚与听证、电商、网络安全、价格、食品安全）：条数齐、关键条文与官方文本一致", () => {
  const db = openLawdb(BASE, { expectedSignerPubPem: PUB });
  const at = (law: string, day = "2026-12-24") => versionAt(db.findLawVersions(law), day);
  const CASES: [string, number, string, [number, RegExp][]][] = [
    ["广告法", 74, "2021-04-29", [[9, /（三）使用“国家级”、“最高级”、“最佳”等用语；/], [55, /广告费用三倍以上五倍以下的罚款/], [57, /二十万元以上一百万元以下的罚款[^]*（一）发布有本法第九条、第十条规定的禁止情形的广告的/]]],
    ["广告绝对化用语执法指南", 12, "2023-02-25", [[9, /初次在广告中使用绝对化用语，危害后果轻微并及时改正的，可以不予行政处罚/]]],
    ["市场监督管理行政处罚程序规定", 87, "2022-11-01", [[64, /自立案之日起九十日内作出处理决定[^]*可以延长三十日/], [82, /自公告发布之日起经过三十日，即视为送达/]]],
    ["市场监督管理行政处罚听证办法", 35, "2021-07-15", [[5, /对自然人处以一万元以上、对法人或者其他组织处以十万元以上罚款/], [7, /自收到告知书之日起五个工作日内提出/]]],
    ["电子商务法", 89, "2019-01-01", [[38, /依法与该平台内经营者承担连带责任/], [42, /未及时采取必要措施的，对损害的扩大部分与平台内经营者承担连带责任/]]],
    ["网络安全法", 81, "2026-01-01", [[23, /国家实行网络安全等级保护制度/], [61, /不履行本法第二十三条、第二十七条规定的网络安全保护义务/]]],
    ["互联网广告管理办法", 32, "2023-05-01", [[9, /广告发布者应当显著标明“广告”/], [10, /确保一键关闭/]]],
    ["价格法", 48, "1998-05-01", [[14, /以低于成本的价格倾销/]]],
    ["食品安全法", 154, "2025-12-01", [[148, /支付价款十倍或者损失三倍的赔偿金/]]],
    ["网络交易监督管理办法", 56, "2025-05-01", [[18, /自动展期、自动续费/]]],
  ];
  for (const [law, n, effective, arts] of CASES) {
    const v = at(law);
    assert.ok(v, `${law} 在库`);
    assert.deepEqual([v!.total_articles, v!.effective], [n, effective], law);
    for (let i = 1; i <= n; i++) assert.ok((db.getArticle(v!.lsv_id, i) ?? "").length > 5, `${law} 第 ${i} 条有正文`);
    for (const [no, re] of arts) assert.match(db.getArticle(v!.lsv_id, no)!, re, `${law} 第 ${no} 条`);
  }
  // 网络安全法只收 2025 年修正后的文本：施行前的时点不拿新条号去套；旧条号写在合读提示里
  assert.equal(at("网络安全法", "2025-12-31"), null);
  assert.match(db.articleNotes(at("网络安全法")!.lsv_id, 23).join(""), /第二十一条/);
  // 指南自己不是处罚依据：不予处罚的那条指回行政处罚法
  assert.match(db.articleNotes(at("广告绝对化用语执法指南")!.lsv_id, 9).join(""), /《行政处罚法》第三十二条、第三十三条/);
  db.close();
});

test("法规条文是完整的一条（V57）：分项连续、末行不是下一节标题；构建时就拦", async () => {
  const { articleDefect } = await import(new URL("../../../content/lawdb/lib/build-util.mjs", import.meta.url).href) as { articleDefect(t: string): string | null };
  assert.match(articleDefect("应当载明下列事项：\n（二）请求事项；\n（三）数额。")!, /第（二）项前面少了内容/);
  assert.match(articleDefect("甲。\n第二分编\u3000典型合同")!, /像标题/);
  assert.match(articleDefect("甲：\n（一）甲；\n（二）不动产抵押")!, /像标题/);
  assert.equal(articleDefect("有下列情形之一：\n（一）甲；\n（二）乙。\n前款情形：\n（一）丙；\n（二）丁。"), null);
  const db = openLawdb(BASE, { expectedSignerPubPem: PUB });
  try {
    const get = (name: string, no: number) => db.getArticle(versionAt(db.findLawVersions(name), "2026-12-24")!.lsv_id, no)!;
    assert.match(get("最高人民法院关于民事执行中变更、追加当事人若干问题的规定", 17), /未缴纳或未足额缴纳出资的股东/);
    assert.match(get("最高人民法院关于人民法院办理财产保全案件若干问题的规定", 1), /（一）申请保全人与被保全人的身份/);
    assert.doesNotMatch(get("中华人民共和国民法典", 594), /分编/);
  } finally { db.close(); }
});
