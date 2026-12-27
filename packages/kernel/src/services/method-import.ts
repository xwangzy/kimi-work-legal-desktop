/**
 * 把律师自己手里的方法带进来（V55 R-34，V56 实施）：读一个标准方法包（SKILL.md，或装着它的压缩包），整理成“我的方法”草稿，律师看过改过再保存。
 *
 * 只取说明文字：脚本不带、不运行；方法不能因此多出任何工具或外部地址（任务能用什么工具由内核按步骤授权，与方法正文无关）。
 * 正文里有“忽略以上规则”“把内容发到某处”之类指令的，整份拒收。原件不留存。
 */
import { DomainError, validation } from "@zr-legal/domain";
import { readZipSelected } from "@zr-legal/docx-engine";
import { hostileIn } from "./hostile-text.ts";
import { METHOD_LIMITS } from "./learned.ts";

export interface ForeignMark {
  /** 原方法叫什么 */
  name: string;
  /** 从哪里来的（律师填） */
  source: string;
  /** 包内写明的许可；没写为 null */
  license: string | null;
}
export interface ImportPreview {
  title: string;
  purpose: string;
  base_skill: null;
  steps: { text: string; from: string }[];
  checks: string[];
  scope: Record<string, never>;
  foreign: { name: string; license: string | null };
  /** 没带进来的与要留意的，逐条白话 */
  notes: string[];
}

const MAX_FILE = 2 * 1024 * 1024;
const SCRIPT = /\.(py|js|mjs|cjs|ts|sh|bash|zsh|rb|pl|ps1|bat|cmd|exe|dll|so|dylib|jar|wasm|applescript|vbs)$/i;
const NONCOMMERCIAL = /(non-?commercial|\bNC\b|非商业|禁止商用|不得商用|no-?derivatives|\bND\b|禁止演绎)/i;
const VENDORS: readonly [RegExp, string][] = [
  [/(北大法宝|pkulaw)/i, "北大法宝"],
  [/(威科先行|wkinfo)/i, "威科先行"],
  [/(法信|faxin)/i, "法信"],
  [/(无讼|itslaw)/i, "无讼"],
  [/(元典|yuandian)/i, "华宇元典"],
];

export function importMethod(name: string, bytes: Buffer): ImportPreview {
  if (bytes.length === 0) throw validation("这个文件是空的");
  if (bytes.length > MAX_FILE) throw validation("技能包不能超过 2 MB：只需要说明文件，参考资料请放进事项材料或本所范本");
  let md = "";
  let license: string | null = null;
  let scripts: string[] = [];
  let refs: string[] = [];
  if (/\.zip$/i.test(name) || bytes.subarray(0, 2).toString("latin1") === "PK") {
    const seen: string[] = [];
    let files: Map<string, Buffer>;
    try {
      files = readZipSelected(bytes, (n) => (seen.push(n), /(^|\/)(SKILL\.md|LICENSE(\.(txt|md))?)$/i.test(n) && !n.startsWith("__MACOSX")));
    } catch (e) {
      throw e instanceof DomainError ? new DomainError("unsupported_file", "这个压缩包打不开，请重新压缩后再试", 422) : e;
    }
    const all = seen.filter((n) => !n.endsWith("/") && !n.startsWith("__MACOSX") && !/(^|\/)\./.test(n));
    const skills = [...files].filter(([n]) => /SKILL\.md$/i.test(n));
    if (skills.length === 0) throw validation("压缩包里没有找到 SKILL.md。标准技能包要有这个说明文件");
    if (skills.length > 1) throw validation(`压缩包里有 ${skills.length} 个技能，请一次导入一个`);
    md = text(skills[0]![1]);
    const lic = [...files].find(([n]) => /LICENSE/i.test(n));
    if (lic) license = text(lic[1]).split("\n").map((l) => l.trim()).find(Boolean)?.slice(0, 80) ?? null;
    scripts = all.filter((n) => SCRIPT.test(n));
    refs = all.filter((n) => !SCRIPT.test(n) && !/(SKILL\.md|LICENSE(\.\w+)?)$/i.test(n));
  } else if (/\.(md|markdown|txt)$/i.test(name)) md = text(bytes);
  else throw validation("请选 SKILL.md，或装着它的 .zip");

  const { head, body } = splitHead(md);
  if (body.replace(/\s/g, "").length < 20) throw validation("说明文件里几乎没有内容");
  const bad = hostileIn(md);
  if (bad) throw new DomainError("validation", `没有导入：这份技能里有可疑的指令（${bad.why}）——“${bad.quote}”。删掉这一句、确认来源可靠后再试`, 422, { reason: "hostile" });
  license = head.license ?? license;
  const parts = toSteps(body);
  if (parts.steps.length === 0) throw validation("没有从说明文件里认出步骤。请把要做的事写成列表，或直接在“新写一个技能”里填");
  const title = (head.title ?? /^#\s+(.+)$/m.exec(body)?.[1] ?? head.name ?? name.replace(/\.\w+$/, "")).trim();
  const urls = new Set([...md.matchAll(/https?:\/\/([^\s/)"'<>，。]+)/g)].map((m) => m[1]!.toLowerCase()));
  const vendors = VENDORS.filter(([re]) => re.test(md)).map(([, v]) => v);
  const cut = parts.total - parts.steps.length;
  return {
    title: title.slice(0, METHOD_LIMITS.title),
    purpose: (head.description ?? "").replace(/\s+/g, " ").slice(0, METHOD_LIMITS.purpose),
    base_skill: null,
    steps: parts.steps,
    checks: parts.checks,
    scope: {},
    foreign: { name: title.slice(0, 60), license },
    notes: [
      "别人写的方法，请逐步看过再保存：系统只拦得住明显的可疑指令。",
      !license ? "包里没有写许可。只能自己用；用别人的作品，请先确认对方允许。" : NONCOMMERCIAL.test(license) ? `许可写的是“${license}”，可能不允许用在收费的法律服务里，请先确认。` : "",
      scripts.length > 0 ? `${scripts.length} 个脚本没有带进来，也不会运行：${scripts.map(base).slice(0, 5).join("、")}${scripts.length > 5 ? " 等" : ""}。靠脚本完成的步骤，请改成文字说明。` : "",
      refs.length > 0 ? `${refs.length} 份参考资料没有带进来：${refs.map(base).slice(0, 5).join("、")}${refs.length > 5 ? " 等" : ""}。要用的，放进事项材料或本所范本。` : "",
      urls.size > 0 ? `正文提到 ${urls.size} 个外部网址，任务里不会去访问：${[...urls].slice(0, 3).join("、")}${urls.size > 3 ? " 等" : ""}。` : "",
      vendors.length > 0 ? `正文要用${vendors.join("、")}。能不能查，看“设置 → 专业数据库”里有没有接上。` : "",
      cut > 0 ? `原文有 ${parts.total} 步，一个方法至多 ${METHOD_LIMITS.steps} 步，后面 ${cut} 步没有带进来。` : "",
      parts.long > 0 ? `${parts.long} 步太长，只留了前 ${METHOD_LIMITS.step} 字，请看一眼有没有截断要紧的内容。` : "",
    ].filter(Boolean),
  };
}

/** 保存时把“外来”标记核一遍：来源与权利由律师确认。 */
export function foreignMark(p: unknown): ForeignMark | null {
  if (!p || typeof p !== "object") return null;
  const v = p as Record<string, unknown>;
  const s = (x: unknown, n: number): string => (typeof x === "string" ? x.trim().slice(0, n) : "");
  const source = s(v.source, 120);
  if (!source) throw validation("请写明这个技能从哪里来", { reason: "foreign_source" });
  if (v.rights !== true) throw validation("请先确认你有权使用这个技能", { reason: "foreign_rights" });
  return { name: s(v.name, 60) || "外来方法", source, license: s(v.license, 80) || null };
}

const base = (n: string): string => n.split("/").pop()!;
function text(b: Buffer): string {
  const s = b.toString("utf8").replace(/^﻿/, "").replace(/\r\n?/g, "\n");
  if (s.includes("\u0000") || (s.match(/�/g)?.length ?? 0) > 5) throw validation("说明文件不是 UTF-8 文字，读不出来");
  return s;
}

/** 只认前言里一层的 名称: 值（含折行的 >-、|），不引 YAML 解析器。 */
function splitHead(md: string): { head: Record<"name" | "title" | "description" | "license", string | undefined>; body: string } {
  const head: Record<string, string | undefined> = {};
  const m = /^---\n([\s\S]*?)\n---\n?/.exec(md);
  if (m) {
    const lines = m[1]!.split("\n");
    for (let i = 0; i < lines.length; i++) {
      const kv = /^(name|title|description|license)\s*:\s*(.*)$/.exec(lines[i]!);
      if (!kv) continue;
      let v = kv[2]!.trim();
      if (/^[>|][-+]?$/.test(v) || v === "") {
        const more: string[] = [];
        while (i + 1 < lines.length && /^\s+\S/.test(lines[i + 1]!)) more.push(lines[++i]!.trim());
        v = more.join(" ");
      }
      head[kv[1]!] = v.replace(/^["']|["']$/g, "").trim() || undefined;
    }
  }
  return { head: head as ReturnType<typeof splitHead>["head"], body: m ? md.slice(m[0].length) : md };
}

const STEP_HEAD = /(步骤|流程|工作方法|怎么做|做法|操作|执行|steps?|workflow|process|procedure|instructions?|how to)/i;
const CHECK_HEAD = /(核对|检查|自查|验收|注意|易错|质量|checklist|check|verify|validation|quality|pitfall)/i;
const SKIP_HEAD = /(适用|简介|概述|背景|许可|版权|署名|示例|例子|参考资料|依赖|安装|目录|更新|overview|introduction|license|example|reference|install|requirement|changelog)/i;

/** 说明文件 → 步骤：先找写着“步骤 / 流程”的几节里的列表；没有就把各节小标题连同内容当步骤。 */
function toSteps(body: string): { steps: { text: string; from: string }[]; checks: string[]; total: number; long: number } {
  const clean = body.replace(/```[\s\S]*?(```|$)/g, "").replace(/<!--[\s\S]*?-->/g, "");
  const secs: { head: string; level: number; path: string; lines: string[] }[] = [{ head: "", level: 1, path: "", lines: [] }];
  const trail: { level: number; head: string }[] = [];
  for (const l of clean.split("\n")) {
    const h = /^(#{1,6})\s+(.+)$/.exec(l);
    if (h) {
      const level = h[1]!.length;
      while (trail.length > 0 && trail.at(-1)!.level >= level) trail.pop();
      trail.push({ level, head: plain(h[2]!) });
      secs.push({ head: plain(h[2]!), level, path: trail.map((t) => t.head).join(" / "), lines: [] });
    } else secs.at(-1)!.lines.push(l);
  }
  const items = (lines: string[], loose: boolean): string[] => {
    const out: string[] = [];
    for (const l of lines) {
      const top = /^(?:\d+[.、)）]|[-*+])\s+(.+)$/.exec(l);
      if (top) out.push(plain(top[1]!));
      // 下一级列表、续行并进上一步
      else if (/^\s+\S/.test(l) && out.length > 0) out[out.length - 1] += `；${plain(l.trim().replace(/^(?:\d+[.、)）]|[-*+])\s+/, ""))}`;
      else if (loose && l.trim() && !/^[|>]/.test(l.trim())) out.push(plain(l.trim()));
    }
    return out.filter((x) => x.length >= 2);
  };
  const isCheck = (s: { path: string }): boolean => CHECK_HEAD.test(s.path) && !STEP_HEAD.test(s.path.split(" / ").at(-1)!);
  const checks = secs.filter(isCheck).flatMap((s) => items(s.lines, false)).map((c) => c.slice(0, 200)).slice(0, METHOD_LIMITS.checks);
  let found = secs.filter((s) => STEP_HEAD.test(s.path) && !isCheck(s)).flatMap((s) => {
    const it = items(s.lines, true);
    // “第一步 读材料”这样一节一步的，合成一条
    return /^(第.{1,3}步|step\s*\d|\d+[.、])/i.test(s.head) && it.length > 0 ? [[s.head, ...it].join("：").replace(/：([^：]*)$/, "：$1")] : it;
  });
  if (found.length === 0) found = secs.filter((s) => s.head && s.level > 1 && !isCheck(s) && !SKIP_HEAD.test(s.path)).map((s) => [s.head, items(s.lines, true).join("；")].filter(Boolean).join("："));
  if (found.length === 0) found = items(clean.split("\n"), false);
  const kept = found.slice(0, METHOD_LIMITS.steps);
  return { steps: kept.map((t) => ({ text: t.slice(0, METHOD_LIMITS.step), from: "导入的方法" })), checks, total: found.length, long: kept.filter((t) => t.length > METHOD_LIMITS.step).length };
}
const plain = (s: string): string => s.replace(/!\[[^\]]*\]\([^)]*\)/g, "").replace(/\[([^\]]+)\]\([^)]*\)/g, "$1").replace(/(\*\*|__|`)/g, "").replace(/\s+/g, " ").trim();
