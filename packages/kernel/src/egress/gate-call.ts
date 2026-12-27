/** 本机套接字上发给出站闸门的一次请求（POST，JSON 进、JSON 出）。专业数据库检索、自有订阅库、通用办公共用；流式的模型请求不走这里。 */
import { request } from "node:http";

export interface GateCall {
  socket: () => Promise<string>;
  /** 这条通道的名字：回得太长时报 `<name>_response_too_large`。 */
  name: "research" | "prodb" | "office";
  path: string;
  token: string;
  body: unknown;
  timeoutMs: number;
  maxMiB: number;
  headers?: Record<string, string>;
}
export async function gateCall(o: GateCall): Promise<{ status: number; json: any }> {
  const socketPath = await o.socket();
  const payload = Buffer.from(JSON.stringify(o.body));
  return new Promise((resolve, reject) => {
    const req = request(
      {
        socketPath,
        path: o.path,
        method: "POST",
        headers: { "content-type": "application/json", "content-length": payload.byteLength, authorization: `Bearer ${o.token}`, host: "gate.kwl", ...o.headers },
        timeout: o.timeoutMs,
      },
      (res) => {
        const chunks: Buffer[] = [];
        let size = 0;
        res.on("data", (c: Buffer) => {
          size += c.byteLength;
          if (size > o.maxMiB * 1024 * 1024) req.destroy(new Error(`${o.name}_response_too_large`));
          else chunks.push(c);
        });
        res.on("end", () => {
          let json: any = {};
          try {
            json = JSON.parse(Buffer.concat(chunks).toString("utf8"));
          } catch {
            // 回的不是 JSON：由调用方按状态码说
          }
          resolve({ status: res.statusCode ?? 0, json });
        });
        res.on("error", reject);
      },
    );
    req.on("timeout", () => req.destroy(new Error("gate_timeout")));
    req.on("error", reject);
    req.end(payload);
  });
}
