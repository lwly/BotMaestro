import { existsSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

/**
 * 打包场景（Resources/harness）没有 node_modules，require.resolve 会失败；
 * bundle 脚本会在 bundle 旁边放一份 openapi.json，优先取它。
 * workspace/dev 场景仍走 @botmaestro/protocol 的 subpath export。
 *
 * 注意：不要在此文件声明顶层 `const require` —— bundle 脚本的 banner
 * 已注入同名垫片，重复声明会在打包后引发 SyntaxError。
 */
function resolveOpenApiPath(): string {
  const beside = join(dirname(fileURLToPath(import.meta.url)), "openapi.json");
  if (existsSync(beside)) return beside;
  return createRequire(import.meta.url).resolve(
    "@botmaestro/protocol/openapi.json",
  );
}

/** Same artifact as `@botmaestro/protocol/openapi.json`. */
export const openApiDocument = JSON.parse(
  readFileSync(resolveOpenApiPath(), "utf8"),
) as Record<string, unknown>;
