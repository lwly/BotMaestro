/**
 * CLI 一次性运行失败时的归因助手。
 *
 * 背景：`agent -p` / `codebuddy -p` 未登录时会把
 * "Authentication required..." 打到 stdout，然后退出码 1（cursor）或 0（codebuddy）。
 * 驱动若只报"进程退出码 N"用户无从下手；这里统一识别登录类错误并给出中文指引。
 */

const AUTH_FAILURE_RE =
  /authentication required|not logged in|please (run|use) .*(login|api-key)|use \/login|set (cursor|codebuddy)_api_key|CURSOR_API_KEY|CODEBUDDY_API_KEY/i;

/** CLI 输出是否为登录类失败。 */
export function cliAuthFailed(output: string): boolean {
  return AUTH_FAILURE_RE.test(output);
}

/** 取 CLI 输出中第一条有信息量的行（截断到 200 字符），供错误消息附带原文。 */
export function firstErrorLine(output: string): string | null {
  // eslint-disable-next-line no-control-regex -- 有意匹配控制字符
  for (const rawLine of output.replace(/\x1b\[[0-9;]*m/g, "").split("\n")) {
    const line = rawLine.trim();
    if (!line) continue;
    if (/^\d+$/.test(line)) continue; // 无信息量的纯数字行
    return line.length > 200 ? `${line.slice(0, 200)}…` : line;
  }
  return null;
}

/** 组合「退出码 + 首行原文」的失败消息；无原文时只报退出码。 */
export function describeCliExit(label: string, code: number, output: string): string {
  const first = firstErrorLine(output);
  return first ? `${label}进程退出码 ${code}：${first}` : `${label}进程退出码 ${code}`;
}

export type CliExitFailure =
  | { kind: "signal"; code: string; signal: string }
  | { kind: "exit"; code: string; exitCode: number };

/** 判定 CLI 进程是否异常结束；被信号杀死时 code 为 null，不能当成正常完成。 */
export function cliExitFailure(exit: {
  code: number | null;
  signal: string | null;
}): CliExitFailure | null {
  if (exit.signal) {
    return { kind: "signal", code: `SIGNAL_${exit.signal}`, signal: exit.signal };
  }
  if ((exit.code ?? 0) !== 0) {
    return { kind: "exit", code: `EXIT_${exit.code}`, exitCode: exit.code! };
  }
  return null;
}
