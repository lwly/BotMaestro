// eslint-disable-next-line no-control-regex -- 有意匹配终端 CSI 控制序列
const ANSI_RE = /\x1b\[[0-9;?]*[A-Za-z]/g;

/** 去掉终端颜色控制序列。 */
export function stripAnsi(text: string): string {
  return text.replace(ANSI_RE, "");
}

/** `devin --version` 形如 `devin 3000.17.16 (hash)`；取第一行作为版本展示。 */
export function parseDevinVersion(output: string): string | null {
  const line = stripAnsi(output)
    .split("\n")
    .map((item) => item.trim())
    .find(Boolean);
  return line ?? null;
}

/** 解析 `devin auth status`；输出形状未公开，按关键字宽容判断。 */
export function parseDevinAuthStatus(output: string): boolean | null {
  const text = stripAnsi(output).toLowerCase();
  if (/not logged in|not authenticated|no credentials|run `?devin auth login`?/.test(text)) {
    return false;
  }
  if (/logged in|authenticated|account|email|organization|org/.test(text)) {
    return true;
  }
  return null;
}

/**
 * 解析 `devin models list --format json`。
 * CLI 输出 shape 未在文档中固定；已观测字段包含 model_uid/slug/aliases，
 * 这里递归收集 model_uid，并兼容少量常见容器字段。
 */
export function parseDevinModelsJson(output: string): string[] {
  const ids = new Set<string>();
  let body: unknown;
  try {
    body = JSON.parse(stripAnsi(output));
  } catch {
    return [];
  }

  const visit = (value: unknown): void => {
    if (Array.isArray(value)) {
      for (const item of value) visit(item);
      return;
    }
    if (typeof value !== "object" || value === null) return;
    const record = value as Record<string, unknown>;
    if (typeof record.model_uid === "string" && record.model_uid.trim()) {
      ids.add(record.model_uid.trim());
    }
    // 兼容未来可能出现的扁平模型条目；uid/id 只在像模型条目的对象里采纳。
    if (
      (typeof record.label === "string" || typeof record.description === "string") &&
      typeof record.uid === "string" &&
      record.uid.trim()
    ) {
      ids.add(record.uid.trim());
    }
    for (const nested of Object.values(record)) visit(nested);
  };
  visit(body);
  return [...ids].sort();
}

/** print 模式 stdout 是最终回答文本；只清理终端控制字符与首尾空白。 */
export function normalizeDevinPrintOutput(output: string): string {
  return stripAnsi(output).replace(/\r\n/g, "\n").replace(/\r/g, "\n").trim();
}
