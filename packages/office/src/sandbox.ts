/**
 * 转换引擎的隔离：引擎是处理外来文件的原生程序（对方发来的 Word、旧格式、WPS），按“可能被文件攻破”对待。
 *
 * macOS：用系统自带的沙箱（sandbox-exec）启动——不许联网、不许再起进程，只能读引擎与字体、只能写这一次的临时文件夹。
 * Windows 与其他：没有同等的系统命令，直接以当前用户的权限启动，**没有系统级隔离**（docs/privacy/residency.json 第 38 类写明）；
 * 各平台都做的：环境变量与工作目录收窄、每次一个临时文件夹用完即删、超时结束进程。
 */
import { existsSync, realpathSync } from "node:fs";

const SANDBOX_EXEC = "/usr/bin/sandbox-exec";

const quote = (p: string): string => `"${p.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;
/** 沙箱按真实路径判断；/tmp、/var 这类符号链接要先解开。 */
const real = (p: string): string => {
  try {
    return realpathSync(p);
  } catch {
    return p;
  }
};

export interface SandboxPaths {
  /** 只读：引擎文件夹、字体文件夹、来源文件。 */
  read: readonly string[];
  /** 可读写：这一次转换的临时文件夹。 */
  write: readonly string[];
  /** 可执行的那一个程序。 */
  exec: string;
}

export function macProfile(p: SandboxPaths): string {
  const rule = (op: string, paths: readonly string[]): string => `(allow ${op} ${[...new Set(paths.flatMap((x) => [x, real(x)]))].map((x) => `(subpath ${quote(x)})`).join(" ")})`;
  return [
    "(version 1)",
    "(deny default)",
    "(deny network*)",
    `(allow process-exec (literal ${quote(real(p.exec))}))`,
    "(allow sysctl-read)",
    "(allow file-read-metadata)",
    // 系统库与字体渲染需要的只读系统位置；不含用户文件夹。时区表也要：排版引擎（JavaScriptCore）遇到日期读不到它就直接退出（演示文稿必现）
    '(allow file-read* (literal "/") (subpath "/usr/lib") (subpath "/System") (subpath "/Library/Apple") (subpath "/usr/share") (subpath "/private/var/db/dyld") (subpath "/private/var/db/timezone") (literal "/dev/null") (literal "/dev/random") (literal "/dev/urandom") (literal "/dev/dtracehelper"))',
    '(allow file-write-data (literal "/dev/null") (literal "/dev/dtracehelper"))',
    '(allow file-ioctl (literal "/dev/dtracehelper"))',
    rule("file-read*", [...p.read, ...p.write]),
    rule("file-map-executable", [...p.read, "/usr/lib", "/System"]),
    rule("file-write*", p.write),
    "(allow mach-lookup (global-name \"com.apple.system.logger\"))",
  ].join("\n");
}

export interface LaunchPlan {
  command: string;
  args: string[];
  /** 有没有系统级沙箱。 */
  sandboxed: boolean;
}

export function sandboxedLaunch(exec: string, args: readonly string[], paths: Omit<SandboxPaths, "exec">, platform: NodeJS.Platform = process.platform): LaunchPlan {
  if (platform === "darwin" && existsSync(SANDBOX_EXEC)) {
    return { command: SANDBOX_EXEC, args: ["-p", macProfile({ ...paths, exec }), exec, ...args], sandboxed: true };
  }
  return { command: exec, args: [...args], sandboxed: false };
}
