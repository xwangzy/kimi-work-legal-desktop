/** 工具参数按结构核对。 */
import { DomainError } from "@zr-legal/domain";

/** 简易 JSON Schema 校验（v0：type/required/properties/additionalProperties/enum/const/minimum/pattern）。 */
export function validateParams(schema: Record<string, any>, params: any, path = "params"): void {
  if (schema.type === "object") {
    if (typeof params !== "object" || params === null || Array.isArray(params)) {
      throw new DomainError("validation", `${path} 须为对象`, 422);
    }
    for (const req of schema.required ?? []) {
      if (!(req in params)) throw new DomainError("validation", `${path}.${req} 缺失`, 422);
    }
    if (schema.additionalProperties === false) {
      const allowed = new Set(Object.keys(schema.properties ?? {}));
      for (const k of Object.keys(params)) {
        if (!allowed.has(k)) throw new DomainError("validation", `${path}.${k} 不在 schema 允许范围`, 422);
      }
    }
    for (const [k, sub] of Object.entries(schema.properties ?? {})) {
      if (k in params) validateParams(sub as Record<string, any>, params[k], `${path}.${k}`);
    }
    return;
  }
  if (schema.oneOf) {
    const errors: string[] = [];
    for (const sub of schema.oneOf) {
      try {
        validateParams(sub, params, path);
        return;
      } catch (e) {
        errors.push((e as Error).message);
      }
    }
    throw new DomainError("validation", `${path} 不匹配任一允许形态: ${errors.join("; ")}`, 422);
  }
  if (schema.const !== undefined && params !== schema.const) {
    throw new DomainError("validation", `${path} 须为常量 ${JSON.stringify(schema.const)}`, 422);
  }
  if (schema.enum && !schema.enum.includes(params)) {
    throw new DomainError("validation", `${path} 须为 ${schema.enum.join("/")}`, 422);
  }
  switch (schema.type) {
    case "string":
      if (typeof params !== "string") throw new DomainError("validation", `${path} 须为字符串`, 422);
      if (schema.pattern && !new RegExp(schema.pattern).test(params)) throw new DomainError("validation", `${path} 格式不符`, 422);
      break;
    case "integer":
      if (!Number.isInteger(params)) throw new DomainError("validation", `${path} 须为整数`, 422);
      if (schema.minimum !== undefined && params < schema.minimum) throw new DomainError("validation", `${path} 小于下限`, 422);
      break;
    case "number":
      if (typeof params !== "number" || !Number.isFinite(params)) throw new DomainError("validation", `${path} 须为数字`, 422);
      if (schema.minimum !== undefined && params < schema.minimum) throw new DomainError("validation", `${path} 小于下限`, 422);
      break;
    case "array":
      if (!Array.isArray(params)) throw new DomainError("validation", `${path} 须为数组`, 422);
      if (schema.items) for (let i = 0; i < params.length; i++) validateParams(schema.items, params[i], `${path}[${i}]`);
      break;
    default:
      break;
  }
}
