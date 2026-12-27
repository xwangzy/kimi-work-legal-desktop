/**
 * 输入框里的附件（V56）：律师把文件放进输入框，就是把它加进所选事项的材料，并指定这次要读它。
 * 选文件走主进程的系统对话框，界面只拿到一次性句柄；这里给原厂输入框一个同名同大小的空文件占位，导入时再换回句柄。
 */
import { api, isPicked, MATERIAL_ACCEPT, pickMaterials, planMaterialImports, type MaterialFile } from "../api.ts";
import { importFailText } from "./errors.ts";
import { importResultText } from "./material-folder.ts";
import { offerAsVersion } from "./word-offer.ts";

const real = new WeakMap<File, MaterialFile>();

/** 占位文件：输入框只用到名字和大小；不写类型，免得它去读图片内容做缩略图 */
export function placeholderFor(f: MaterialFile): File {
  if (!isPicked(f)) return f;
  const p = new File([], f.name);
  Object.defineProperty(p, "size", { value: f.size });
  real.set(p, f);
  return p;
}
export const realFile = (f: File): MaterialFile => real.get(f) ?? f;

/** 只取桌面端的一次性句柄（办公、问答的附件须经主进程读文件）；网页开发形态没有句柄 */
export async function handleOf(f: Blob): Promise<string | null> {
  const r = real.get(f as File);
  if (r && isPicked(r)) return r.handle;
  // 拖进来的文件：由主进程按真实路径换成句柄；粘贴的没有路径
  return (await window.zrKernel?.fileHandleFor?.(f as File).catch(() => null))?.handle ?? null;
}
/** 按扩展名选文件，给原厂输入框用；取消时返回空数组。 */
export async function pickByExt(extensions: string[]): Promise<File[]> {
  if (window.zrKernel?.pickFiles) return ((await window.zrKernel.pickFiles({ extensions, multiple: true })) ?? []).map(placeholderFor);
  return pickInBrowser(extensions.map((e) => `.${e}`).join(","));
}

/** 选材料：与材料页同一个系统选择框。取消时返回空数组。 */
export async function pickForComposer(): Promise<File[]> {
  if (!window.zrKernel?.pickFiles) return pickInBrowser(MATERIAL_ACCEPT);
  let got: File[] = [];
  await pickMaterials(null, (files) => void (got = files.map(placeholderFor)));
  return got;
}

/** 网页开发形态：浏览器的文件选择 */
function pickInBrowser(accept: string): Promise<File[]> {
  return new Promise((resolve) => {
    const input = document.createElement("input");
    input.type = "file";
    input.multiple = true;
    input.accept = accept;
    input.onchange = () => resolve(Array.from(input.files ?? []));
    input.oncancel = () => resolve([]);
    input.click();
  });
}

export interface AttachResult {
  documentIds: string[];
  /** 要告诉律师的一两句（存进了哪里、已在本事项、展开时跳过了哪些） */
  notes: string[];
  fails: string[];
  /** 律师选了“作为新版本导入”：去成果页 */
  go: string | null;
}

/** 把一份文件（也可以是压缩包、文件夹）放进事项。单份失败不抛错，原因写在 fails 里。 */
export async function attachToMatter(matterId: string, file: MaterialFile): Promise<AttachResult> {
  const out: AttachResult = { documentIds: [], notes: [], fails: [], go: null };
  const offer = await offerAsVersion(matterId, [file]);
  if (offer.fail) out.fails.push(offer.fail);
  out.go = offer.go;
  if (offer.files.length === 0) return out;
  const plan = await planMaterialImports(matterId, offer.files, (f) => api.importMaterial(matterId, f));
  for (const s of plan.skipped) out.fails.push(`${s.name}：${s.reason}`);
  out.notes.push(...plan.notes);
  for (const job of plan.jobs) {
    try {
      const r = await job.run();
      out.documentIds.push(r.document_version_id);
      if (r.duplicate || r.marking_notice) out.notes.push(`${job.name}：${importResultText(job.name, r)}`);
    } catch (e) {
      out.fails.push(importFailText(job.name, (e as Error).message));
    }
  }
  plan.done();
  if (plan.jobs.length > 1) out.notes.unshift(`${file.name}：展开后加入 ${out.documentIds.length} 份材料`);
  return out;
}

/** 附件另成一条显示时，正文里末尾重复的《文件名》去掉；句子中间提到的保留 */
export function trimTail(text: string, names: readonly string[]): string {
  let out = text.trim();
  for (let again = true; again; ) {
    again = false;
    for (const n of names) {
      const tag = `《${n.replace(/\.[^.]+$/, "")}》`;
      if (out.endsWith(tag) && out.length > tag.length) {
        out = out.slice(0, -tag.length).trimEnd();
        again = true;
      }
    }
  }
  return out;
}
