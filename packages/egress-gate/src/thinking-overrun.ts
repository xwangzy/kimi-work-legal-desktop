/**
 * 想得太久、把输出上限写满却一个字的结果都没有（V56 真实任务，D-546）。
 *
 * 真实模型审合同：一步的思考写满 32,000 个 token 就被截断，没有正文也没有工具调用，引擎按“空回复”把同一个请求原样重发，
 * 连着四次、12 分钟、十二万多个 token，什么都没留下。原样重发多半还是同一个结果，所以同一个请求再来时把思考强度降下来：
 * 第一次重发用“高”，之后用“低”。换了内容的下一步照常，不受影响。只对按强度调思考的模型（K3 系）生效。
 *
 * 只看结构（有没有正文、有没有工具调用、为什么停），不留任何文字；按请求摘要记，任务结束或超出条数即忘。
 */
const VISIBLE = /"(?:content|arguments)"\s*:\s*"(?!")|"tool_calls"\s*:\s*\[\s*\{/;
const CUT = /"finish_reason"\s*:\s*"(?:length|max_tokens)"/;
const KEEP = 400;

/** 看一条响应流：一块一块喂进来，结束后问是不是“想满了、没结果”。块的边界可能把字段切开，留一小段接着看。 */
export class OverrunWatch {
  private carry = "";
  private visible = false;
  private cut = false;

  feed(piece: string): void {
    if (this.visible) return;
    const s = this.carry + piece;
    if (VISIBLE.test(s)) this.visible = true;
    if (CUT.test(s)) this.cut = true;
    this.carry = s.slice(-80);
  }

  get overran(): boolean {
    return this.cut && !this.visible;
  }
}

/** 每个请求（任务 + 请求摘要）想满过几次。 */
export class ThinkingOverruns {
  private readonly n = new Map<string, number>();
  private static key = (runId: string, sha: string): string => `${runId}|${sha}`;

  /** 这个请求该用哪一档：没想满过返回 null（照原来的发）。 */
  effortFor(runId: string, sha: string, now?: unknown): "high" | "low" | null {
    const k = this.n.get(ThinkingOverruns.key(runId, sha)) ?? 0;
    // 本来就是“高”（或更低）的，再发一次“高”等于原样重来：直接用低
    return k === 0 ? null : k === 1 && now !== "high" && now !== "medium" ? "high" : "low";
  }

  note(runId: string, sha: string): void {
    const k = ThinkingOverruns.key(runId, sha);
    const v = (this.n.get(k) ?? 0) + 1;
    this.n.delete(k);
    this.n.set(k, v);
    while (this.n.size > KEEP) this.n.delete(this.n.keys().next().value!);
  }
}

/** 按强度调思考的模型：K3 系（别名 legal/k3、上游名 kimi-k3.x）。 */
export const takesEffort = (model: string | null): boolean => /(?:^|[/-])k3/.test(model ?? "");
