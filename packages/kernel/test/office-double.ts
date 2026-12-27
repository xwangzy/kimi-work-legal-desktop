/**
 * 编辑器与转换引擎的替身：底稿就是原文件，一条改动 = 把某段改成某句话（修订、署名都是真的）；PDF 的一条改动 = 在原件后面追加一条批注。
 * 会话、协同协议、自动保存、工作副本都走真的；真实引擎见 packages/office/test/engine.test.ts。
 */
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { editBlockText, projectDocx } from "@zr-legal/docx-engine";
import { EditorHost, type OfficeConverter, writeSelection } from "@zr-legal/office";
import { OfficeEngine } from "../src/services/office-engine.ts";

export const office = {
  /** 设成真：合成文件一直失败（转换进程被拦下、磁盘满） */
  broken: false,
};

export function installOfficeDouble(): void {
  const assets = mkdtempSync(join(tmpdir(), "kwl-office-double-"));
  writeFileSync(join(assets, "font_selection.bin"), writeSelection([]));
  writeFileSync(join(assets, "AllFonts.js"), 'window["__fonts_files"] = [];\nwindow["__fonts_infos"] = [];');
  const converter = {
    convert: async (r: any) => {
      let b: Buffer = r.from;
      if (r.to !== "editor") {
        if (office.broken) throw new Error("转换进程没有起来");
        for (const run of r.changes ?? [])
          for (const item of run.items as string[]) {
            const c = JSON.parse(JSON.parse(item)) as { at: string; text: string; by: string };
            if (b.subarray(0, 5).toString() === "%PDF-") {
              b = Buffer.concat([b, Buffer.from(`\n%批注 ${c.by}：${c.text}\n`)]);
              continue;
            }
            const i = projectDocx(b).blocks.findIndex((x) => x.text.includes(c.at));
            assert.ok(i >= 0, `没有这一段：${c.at}`);
            b = editBlockText(b, i, c.text, { author: c.by });
          }
      }
      return { bytes: b, media: new Map(), ms: 1, sandboxed: true };
    },
  } as unknown as OfficeConverter;
  const hosts = new WeakMap<object, EditorHost>();
  OfficeEngine.prototype.host = async function (this: object) {
    let h = hosts.get(this);
    if (!h) hosts.set(this, (h = new EditorHost({ converter, assetsRoot: assets, webRoot: assets, fontIndex: join(assets, "AllFonts.js"), embedder: "kwl://app", rights: { branding: true, customization: true, advancedApi: true } })));
    return h;
  };
}

/** 一条“把含 at 的那段改成 text”的保存消息，形状与真实编辑器发的一样。 */
export const writeMsg = (at: string, text: string, by: string): unknown => ({ msg: { type: "saveChanges", changes: JSON.stringify([JSON.stringify({ at, text, by })]), startSaveChanges: true, endSaveChanges: true, deleteIndex: -1, releaseLocks: true, unlock: false } });
