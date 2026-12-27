/**
 * 方法正文里写死的法条，构建时逐处核（V57 D-701）。
 *
 * 以前靠人记得改：法规换版、条号重排之后，正文里的旧条号没有人发现（律师法 2026 年修正后利益冲突由第三十九条变成第四十二条，
 * 访谈纪要方法一直写着第三十九条）；法规库补收之后，正文仍写“条号待核”。这里查四件事：
 *  1. 条号在不在：引的法在随附法规库里、现行版本有这一条；
 *  2. 说的是不是这一条：引用所在的那句（表格取整行）与条文原文至少有两处相同的三字词；对不上的，须在 law-refs.json 里登记
 *     条文中的一句原文（人看过原文才写得出来），登记的那句以后不在条文里了同样报错；
 *  3. 库里已经有的法，不写“条号待核”“法规库没有收录”；
 *  4. 已登记换版日期的法（如商标法 2027-01-01 起重排条号），正文不写死条号，由工具按时点取。
 * 数据取 content/lawdb/sources/laws.json（法规库的唯一数据源），不依赖先构建法规库。
 */
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { extractCitations } from "../../packages/kernel/src/tools/tools/citations.ts";
import { lawNameCandidates } from "../../packages/kernel/src/tools/tools/law-names.ts";

const here = dirname(fileURLToPath(import.meta.url));
const norm = (s) => s.replace(/[《》〈〉\s]/g, "").replace(/\(/g, "（").replace(/\)/g, "）");
/** 每部法都有的词，相同了也说明不了什么。 */
const COMMON = new Set(["当事人", "人民法", "民法院", "的人民", "之日起", "有下列", "下列情", "列情形", "情形之", "形之一", "用人单", "人单位", "劳动者", "劳动合", "动合同", "的规定", "应当在", "法律规", "律规定", "依照本"]);

function trigrams(s) {
  const out = new Set();
  for (const run of s.match(/[一-龥]+/g) ?? []) for (let i = 0; i + 3 <= run.length; i++) out.add(run.slice(i, i + 3));
  return out;
}

export function loadLaws(file = join(here, "..", "lawdb", "sources", "laws.json")) {
  const { laws } = JSON.parse(readFileSync(file, "utf8"));
  const byName = new Map();
  for (const l of laws) for (const n of [l.law_name, ...(l.aliases ?? [])]) byName.set(norm(n), l);
  const asOf = laws.flatMap((l) => l.versions.map((v) => v.collected_at ?? "")).sort().at(-1).slice(0, 10);
  return { laws, byName, asOf };
}

const versionOf = (law, asOf) => law.versions.filter((v) => v.effective <= asOf && (!v.superseded || v.superseded > asOf)).at(-1) ?? null;
const articleOf = (v, no) => {
  const a = Array.isArray(v.articles) ? v.articles.find((x) => Number(x.no ?? x.article_no) === no) : v.articles[String(no)];
  // “第二百一十九条之一”写在主条的 sub 里，连着一起比
  return a === undefined ? null : typeof a === "string" ? a : a.text === undefined ? (a.content ?? null) : [a.text, ...(a.sub ?? []).map((x) => x.text)].join("\n");
};

/** 引用所在的那一句；表格取整行（依据栏与要点栏分开写）。 */
export function contextOf(text, offset) {
  const ls = text.lastIndexOf("\n", offset - 1) + 1;
  const end = text.indexOf("\n", offset);
  const line = text.slice(ls, end < 0 ? text.length : end);
  if (/^\s*\|/.test(line)) return line;
  const at = offset - ls;
  const from = Math.max(line.lastIndexOf("。", at), line.lastIndexOf("；", at)) + 1;
  const to = line.slice(at).search(/[。；]/);
  return line.slice(from, to < 0 ? line.length : at + to);
}

/**
 * @param files {path, text}[]  方法正文与参考文件
 * @param reg   law-refs.json：checked（条 → 条文里的一句原文）、old_numbers（正文说的就是旧条号）、not_in_library（库里没有、确需写条号的）
 * @returns 问题清单（空 = 通过）
 */
export function checkLawRefs(files, reg, { byName, asOf } = loadLaws()) {
  const find = (n) => [n, ...lawNameCandidates(n)].map((x) => byName.get(norm(x))).find(Boolean) ?? null;
  const problems = [];
  const used = new Set();
  // 只收了目录、没有条文的（网络数据安全管理条例）不算“库里有”
  const names = [...byName.entries()].filter(([n, l]) => n.length >= 3 && l.versions.some((v) => Object.keys(v.articles ?? {}).length > 0)).map(([n]) => n).sort((a, b) => b.length - a.length);
  for (const f of files) {
    const where = (offset) => `${f.path}:${f.text.slice(0, offset).split("\n").length}`;
    for (const c of extractCitations(f.text)) {
      const law = find(c.law);
      const key = `${law ? (law.aliases?.[0] ?? law.law_name) : c.law}#${c.article}`;
      if (!law) {
        if (reg.not_in_library?.[key]) used.add(`n:${key}`);
        else problems.push(`${where(c.offset)}：${c.raw} —— 法规库没有收录这部法，核不了条号：删去条号只写要点，或在 law-refs.json 的 not_in_library 写明依据`);
        continue;
      }
      const line = f.text.slice(f.text.lastIndexOf("\n", c.offset) + 1).split("\n")[0];
      if (reg.old_numbers?.[key] && /旧法条号|旧条号|对应现行/.test(line)) {
        used.add(`o:${key}`);
        continue;
      }
      const v = versionOf(law, asOf);
      if (!v) {
        problems.push(`${where(c.offset)}：${c.raw} —— 这部法在 ${asOf} 没有施行中的版本`);
        continue;
      }
      if (v.superseded) problems.push(`${where(c.offset)}：${c.raw} —— 这部法 ${v.superseded} 起换新版、条号会变：不写死条号，写主题，由工具按时点取`);
      const body = articleOf(v, c.article);
      if (body === null) {
        problems.push(`${where(c.offset)}：${c.raw} —— 现行版本没有这一条（共 ${v.total_articles} 条）`);
        continue;
      }
      const said = reg.checked?.[key];
      if (said !== undefined) {
        used.add(`c:${key}`);
        if (!norm(body).includes(norm(said))) problems.push(`${where(c.offset)}：${c.raw} —— law-refs.json 登记的“${said}”已不在现行条文里：条号可能变了，重新核对`);
        continue;
      }
      const article = trigrams(body);
      const hits = [...trigrams(contextOf(f.text, c.offset).replace(/《[^》]*》/g, "｜"))].filter((g) => !COMMON.has(g) && article.has(g));
      if (hits.length < 2) problems.push(`${where(c.offset)}：${c.raw} —— 这一句与条文对不上（条文开头：${body.slice(0, 40).replace(/\n/g, " ")}……）：核对条号；确实是这一条的，在 law-refs.json 的 checked 里登记 "${key}" 与条文中的一句原文`);
    }
    // 库里已有的法还写着“待核”“没有收录”
    const cells = f.text.split(/[\n|。；]/);
    for (const cell of cells) {
      const pending = /(?:条号|条文|项号|款号)[^，,]{0,8}待核|第[一二三四五六七八九十百零〇\d]+条[^，,；]{0,10}待核|条文（待核）/.exec(cell);
      const missing = /(?:未收录|没有收录|没收录|尚未收录|可能未收录)/.exec(cell);
      if (!pending && !missing) continue;
      // 按长名在前认，认过的字不再认：“仲裁法司法解释”不当成“仲裁法”
      let rest = norm(cell).replace(/[^，,、（(]{0,12}(?:的)?(?:司法解释|若干问题的解释)(?!（[一二三四五]）)/g, (m) => (byName.has(norm(m)) ? m : "〇"));
      const named = [];
      for (const n of names) if (rest.includes(n)) { named.push(byName.get(n).law_name); rest = rest.split(n).join("〇"); }
      if (named.length === 0) continue;
      if ((reg.pending_ok ?? []).some((p) => cell.includes(p.text) && used.add(`p:${p.text}`))) continue;
      problems.push(`${f.path}：“${cell.trim().slice(0, 60)}” —— 《${[...new Set(named)].join("》《")}》已在法规库，取原文核对后写实，不写“${(pending ?? missing)[0]}”`);
    }
  }
  // 没人用的登记删掉，免得以为它还在看着
  for (const [k, prefix] of [["checked", "c"], ["old_numbers", "o"], ["not_in_library", "n"]]) for (const key of Object.keys(reg[k] ?? {})) if (!used.has(`${prefix}:${key}`)) problems.push(`law-refs.json：${k} 里的 ${key} 已没有方法在用，删掉`);
  for (const p of reg.pending_ok ?? []) if (!used.has(`p:${p.text}`)) problems.push(`law-refs.json：pending_ok 里的“${p.text}”已没有方法在用，删掉`);
  return problems;
}
