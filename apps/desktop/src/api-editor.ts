/** 文书编辑器（ONLYOFFICE）的接口（V57）。返回形状以内核 editor-api.ts 为准。 */
import { invoke } from "./api.ts";

export interface EditorOpened {
  sid: string;
  /** 宿主页在编辑器来源下的地址 */
  page: string;
  view: boolean;
  artifact_version_id?: string;
  /** 打开时工作副本的修订号 */
  rev: number;
  /** 和同事一起编辑：此刻在场的人 */
  room?: EditorRoom;
  /** 我单独写的（断网时），进来之前另存成了哪几版 */
  kept?: string[];
}
/** 一起编辑的房间：谁在、有没有人请大家停一下、和同事那边连着没有。 */
export interface EditorRoom {
  people: { user_id: string; name: string; view: boolean; me: boolean }[];
  frozen: { me: boolean; text: string } | null;
  /** live 连着；offline 刚断开在重连；local 先写在这台电脑上 */
  state: "live" | "offline" | "local" | "moved" | "denied" | "diverged";
}
export interface EditorSaved {
  artifact_version_id: string;
  rev: number;
  committed: boolean;
}
/** 编辑器里的一处修改（与成果页侧栏的一条对应） */
export interface EditorChange {
  kind: string;
  author: string;
  /** 所在段全部的字，连同没处理的加和删，去掉空白 */
  para: string;
  /** 一样的段不止一处时，是第几处 */
  nth: number;
  /** 这处修改占哪几截字（按 para 数） */
  cuts: { kind: "add" | "del"; from: number; to: number }[];
}

/** 编辑器打开什么：成果、材料原件、将要交出去的对外版、通用办公做出来的文件。后三种只看。 */
export type EditorSource =
  | { artifact_version_id: string }
  | { document_version_id: string }
  | { external: { artifact_version_id: string; form: "clean" | "redline"; baseline?: string; visible_label: boolean; parties_note?: string } }
  | { office: { job_id: string; turn: number; output: string } };

let caps: Promise<{ available: boolean; extensions: string[] }> | null = null;
export const editorApi = {
  /** 一次启动内不会变，只问一次；没问成的下次再问。 */
  capabilities: (): Promise<{ available: boolean; extensions: string[] }> => {
    caps ??= invoke<{ available: boolean; extensions: string[] }>("editor.capabilities", {}).catch(() => {
      caps = null;
      return { available: false, extensions: [] };
    });
    return caps;
  },
  open: (p: EditorSource & { view?: boolean; reopen?: boolean; theme: "light" | "dark"; password?: string }) => invoke<EditorOpened>("editor.open", p),
  save: (sid: string) => invoke<EditorSaved>("editor.save", { sid }),
  /** 有人请大家停一下：手头的已经交完了 */
  idle: (sid: string) => invoke<{ ok: boolean }>("editor.idle", { sid }),
  /** 马上要让编辑器交出手头的改动；leaving：交完就关，同一份文书这时又打开的，内核等它交完再开 */
  handover: (sid: string, leaving = false) => invoke<{ ok: boolean }>("editor.handover", { sid, leaving }),
  /** 这个窗口现在还能不能看：denied 为 true 表示事项设了隔离或本人被移出，内核已把它关掉 */
  state: (sid: string) => invoke<{ open: boolean; denied?: true }>("editor.state", { sid }),
  /** closed 为 false：还有内容没存上，窗口留着接着试，存上后（editor.saved）再关一次 */
  close: (sid: string) => invoke<{ closed: boolean; failed?: string | null }>("editor.close", { sid }),
};

const DEV_PORT = (import.meta as { env?: { DEV?: boolean; VITE_KWL_BRIDGE_PORT?: string } }).env;
/** 编辑器在自己的来源里：桌面端是专用协议（editorOrigin 只在界面用例里给），浏览器联调时是开发桥的下一个端口。 */
export const EDITOR_ORIGIN = typeof window !== "undefined" && window.zrKernel ? (window.zrKernel.editorOrigin ?? "kwl-office://editor") : `http://127.0.0.1:${Number(DEV_PORT?.VITE_KWL_BRIDGE_PORT ?? 7720) + 1}`;
