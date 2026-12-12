import type { Context } from "hono";
import type { ContentfulStatusCode } from "hono/utils/http-status";
import { ZodError } from "zod";
import type { AppErrorCode } from "@botmaestro/protocol";

export class AppError extends Error {
  constructor(
    readonly code: AppErrorCode,
    message: string,
    readonly status: ContentfulStatusCode = 400,
  ) {
    super(message);
    this.name = "AppError";
  }
}

export function errorHandler(err: Error, c: Context) {
  if (err instanceof AppError) {
    return c.json(
      { error: { code: err.code, message: err.message } },
      err.status as ContentfulStatusCode,
    );
  }
  if (err instanceof ZodError) {
    return c.json(
      { error: { code: "VALIDATION", message: "请求参数无效" } },
      400,
    );
  }
  if (err instanceof SyntaxError) {
    return c.json(
      { error: { code: "VALIDATION", message: "请求体不是合法 JSON" } },
      400,
    );
  }
  console.error(err);
  return c.json(
    { error: { code: "INTERNAL", message: "服务器内部错误" } },
    500,
  );
}