import assert from "node:assert/strict";
import { test } from "node:test";
import { extractCitations, unrecognizedArticleRefs } from "../src/tools/tools/citations.ts";

const of = (t: string): string[] => extractCitations(t).map((c) => `${c.law}/${c.article}`);

test("括号里顺带注的法条，不改变后面裸写条号说的是哪部法", () => {
  const t = "承运人可依《海商法》第八十九条主张不赔。\n电子邮件可视为书面形式（《民法典》第四百六十九条第三款），若期内发过邮件，第八十九条的障碍可能不成立；";
  const got = of(t);
  assert.ok(got.filter((x) => x === "海商法/89").length === 2, got.join(" "));
  assert.ok(!got.includes("民法典/89"));
});

test("别处没写过这一条，又说到两部法：不猜，算没认出", () => {
  const t = "依《海商法》第五十一条构成迟延。\n可视为书面形式（《民法典》第四百六十九条第三款），第八十九条不适用。";
  const found = extractCitations(t);
  assert.ok(!found.some((c) => c.article === 89));
  assert.equal(unrecognizedArticleRefs(t, found), 1);
});

test("全文只说一部法、括号没收、不在括号里的，照旧顺着算", () => {
  assert.ok(of("违约金可以调整（《民法典》第五百八十五条），第五百八十四条同样适用。").includes("民法典/584"));
  assert.ok(of("依《海商法》第五十一条构成迟延。\n赔偿范围见（《民法典》第五百八十四条，第五百八十五条）。").includes("民法典/585"));
  assert.ok(of("依《海商法》第五十一条构成迟延。\n《民法典》第五百八十四条规定赔偿范围，第五百八十五条规定违约金。").includes("民法典/585"));
});
