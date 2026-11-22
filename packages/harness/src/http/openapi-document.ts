import { readFileSync } from "node:fs";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);

/** Same artifact as `@botmaestro/protocol/openapi.json`. */
export const openApiDocument = JSON.parse(
  readFileSync(
    require.resolve("@botmaestro/protocol/openapi.json"),
    "utf8",
  ),
) as Record<string, unknown>;