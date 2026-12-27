/** 任务页的几块：进度、步骤、正在写的稿子、成果按钮、要求与引用（V56 从 RunView.tsx 拆出）。 */
import { downloadPlan } from "../lib/download.ts";
import { isWord, docHref, editHref, signHref } from "../lib/doc-page.ts";
import { api, type RunEvent } from "../api.ts";
import { nav } from "../App.tsx";
import { CITE_STATE_LABELS, EFFECTIVENESS_LABELS, stepTime } from "../lib/labels.ts";
import { tokens as renderTokens, Markdown } from "../components/Markdown.tsx";
import { type Step, stepClass } from "../lib/timeline.ts";
import { Icon } from "../components/Icons.tsx";
import { KimiIcon } from "@zr-legal/kimi-ui/react";
import type { ProgressViewModel } from "../lib/progress.ts";
import { KimiMark } from "../components/Brand.tsx";

/** 下载按钮按文件类型说清下载的是什么（D-2）；Markdown 成果下载成 Word（B-4）。 */
export function downloadLabel(filename: string): string {
  return downloadPlan(filename).label;
}

/** primary=false：同屏已有主按钮（待处理的审查意见），这里的动作降为次按钮（复核 S7B-01）。 */
export function ArtifactActions({ artifact, restore, onError, review = true, running = false }: { artifact: any; restore: (t: string) => string; onError: (m: string) => void; review?: boolean; running?: boolean }) {
  if (!artifact) return null;
  const word = isWord(artifact.filename);
  const editable = word || /\.(xlsx|pptx)$/i.test(String(artifact.filename ?? ""));
  return (
    <div className="artifact-actions">
      <button
        type="button"
        className="run-top-btn"
        title={`${downloadLabel(String(artifact.filename ?? ""))}（下载会记录在事项日志里）`}
        aria-label={downloadLabel(String(artifact.filename ?? ""))}
        onClick={() =>
          void api
            .downloadArtifact(artifact.artifact_version_id, restore(String(artifact.filename ?? "")))
            .then((saved) => (saved ? api.deliver({ artifact_version_id: artifact.artifact_version_id, action: "download" }) : undefined))
            .catch((e) => onError(e.message))
        }
      >
        <KimiIcon name="download" />
      </button>
      {/* 第 71 批第二轮（区域 8）：任务还在处理时先交出的文件（例如先出测算表、再写测算说明）不能提交复核——半成品送去复核会被后面的版本推翻 */}
      {review && artifact.status === "draft" && running && (
        <>
          <button className="btn-primary" disabled title={editable ? "任务完成后再打开修改" : "任务完成后才能送签发"}>
            {editable ? "打开修改" : "送签发"}
          </button>
          <span className="muted art-submit-why">{editable ? "完成后可打开" : "完成后可送签发"}</span>
        </>
      )}
      {review && editable && artifact.status === "draft" && !running && (
        <button className="btn-primary" title={word ? "逐处看修改、改字、提意见，改好再送签发" : "直接在里面改，改好再送签发"} onClick={() => nav(editHref(artifact.artifact_version_id, artifact.filename))}>
          打开修改
        </button>
      )}
      {review && !editable && artifact.status === "draft" && !running && (
        <button
          className="btn-primary"
          onClick={async () => {
            try {
              await api.submitReview(artifact.artifact_version_id);
              nav(`/review/${artifact.artifact_version_id}`);
            } catch (e) {
              onError((e as Error).message);
            }
          }}
        >
          送签发
        </button>
      )}
      {review && artifact.status === "pending_review" && <button className="btn-primary" onClick={() => nav(signHref(artifact.artifact_version_id, artifact.filename))}>去签发</button>}
    </div>
  );
}

export function Citations({ ev }: { ev: RunEvent | undefined }) {
  const verdicts: any[] = ev?.payload?.verdicts ?? [];
  const intercepted: any[] = ev?.payload?.intercepted_items ?? [];
  if (!ev) return <p className="muted">本任务没有引用核验结果。</p>;
  return (
    <>
      {intercepted.length > 0 && <div className="banner banner-red">本次拦截 {intercepted.length} 条无法核实的引用（不静默删除，复核确认前不得作为依据）。</div>}
      {verdicts.map((v, i) => (
        <div className="verdict" key={i}>
          <div>
            <span className="raw">{v.raw}</span> <span className={`cite-state cite-${v.state}`}>{CITE_STATE_LABELS[v.state] ?? v.state}</span>
          </div>
          <div className="row">{v.matched_law_name ?? "未匹配法源"}{v.effectiveness ? `〔${EFFECTIVENESS_LABELS[v.effectiveness] ?? v.effectiveness}〕` : ""}</div>
          {v.reasons?.map((r: string, j: number) => <div className="row" key={j}>{r}</div>)}
          {v.suggestion && <div className="row suggestion">建议：{v.suggestion}</div>}
        </div>
      ))}
    </>
  );
}

/** 时间线的一步：律师层显示相对时间、处理细节显示时分秒，悬停看完整时间（Y4 R-12）。 */
export function StepRow({ s, now, tokenMap, showTime, you = "" }: { s: Step; now: number; tokenMap: Map<string, string | null>; showTime: boolean; /** 不为空：这一步正等律师（画成橙色节点，写下面有几件、几题）。 */ you?: string }) {
  const t = showTime ? stepTime(s.at, s.level, now) : null;
  return (
    // 第 51 批：标题与时间同一行（时间是从属信息，靠右淡出），说明另起一行；节点按状态着色，见 styles-run.css
    <div className={`step ${you ? "step-you" : `step-${stepClass(s.icon)}`}${s.level === "detail" ? " step-detail-level" : ""}`}>
      <span className="step-dot" aria-hidden="true">{s.icon === "ok" ? <Icon.check /> : s.icon === "fail" ? <Icon.x /> : null}</span>
      <div className="step-body">
        <div className="step-line">
          <span className="step-title">{s.title}</span>
          {(t || s.meta) && (
            <span className="step-meta">
              {t && <time dateTime={s.at} title={t.title}>{t.text}</time>}
              {t && s.meta ? " · " : ""}
              {s.meta}
            </span>
          )}
          {you && <span className="step-you-hint">{you}</span>}
        </div>
        {s.detail && <div className="step-detail">{renderTokens(s.detail, tokenMap)}</div>}
        {s.fold && (
          <details className="step-fold">
            <summary>{s.fold.label}</summary>
            <div className="step-detail">{renderTokens(s.fold.text, tokenMap)}</div>
          </details>
        )}
      </div>
    </div>
  );
}

/**
 * 执行态过程面板（K7-P）：工作清单、后台任务、进展通知、上下文整理。
 * 第 51 批：去掉左侧竖条与描边，改为一块浅底面板，块与块之间用留白分开；工作清单带真实计数与细进度条（完成数 / 总数，不估算）；
 * 正在做的一项用 Kimi 蓝点、做完的打勾、没做的空心圈；“助手的进展”前面是 Kimi 标识，读起来是助手在汇报。
 */
export function ProgressPanel({ vm, tokenMap }: { vm: ProgressViewModel; tokenMap: Map<string, string | null> }) {
  return (
    <div className="progress-panel run-panel" aria-live="polite">
      {vm.tasks && (
        <div className="progress-block muted">
          {/* 后台任务描述是模型写的文字（令牌形态）：逐项还原代号（复核 B4-B03） */}
          {vm.tasks.title}：
          {vm.tasks.items.map((t, i) => (
            <span key={i}>
              {i > 0 ? "；" : ""}
              {renderTokens(t, tokenMap)}
            </span>
          ))}
        </div>
      )}
      {vm.notes.length > 0 && (
        <div className="progress-block progress-notes">
          {vm.notes.map((n, i) => (
            <div key={i} className="progress-note">
              <div className="progress-note-head">
                <KimiMark className="progress-note-mark" />
                助手的进展
              </div>
              <Markdown text={n.text} tokenMap={tokenMap} />
            </div>
          ))}
        </div>
      )}
      {vm.compaction && <div className="progress-block muted">{vm.compaction}</div>}
    </div>
  );
}

/** 读取任务之前的时间线占位（第 51 批）：三个节点 + 一行字的骨架，延迟出现。 */
export function TimelineSkeleton() {
  return (
    <div className="timeline timeline-skel kwl-skel" role="status" aria-label="正在载入任务">
      {["42%", "58%", "36%"].map((w) => (
        <div key={w} className="step">
          <span className="step-dot" aria-hidden="true" />
          <span className="kwl-skel-line" style={{ width: w }} />
        </div>
      ))}
    </div>
  );
}

