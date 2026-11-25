import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

/** Mirrors `packages/harness/src/http/routes/*` (Hono path style `:param`). */
const HARNESS_ROUTES = [
  { method: "get", path: "/openapi.json" },
  { method: "get", path: "/health" },
  { method: "get", path: "/channels" },
  { method: "post", path: "/channels" },
  { method: "get", path: "/channels/:channelId" },
  { method: "get", path: "/channels/:channelId/roster" },
  { method: "patch", path: "/channels/:channelId" },
  { method: "delete", path: "/channels/:channelId" },
  { method: "post", path: "/channels/:channelId/bots/:botId" },
  { method: "delete", path: "/channels/:channelId/bots/:botId" },
  { method: "get", path: "/bots" },
  { method: "post", path: "/bots" },
  { method: "get", path: "/bots/:botId" },
  { method: "patch", path: "/bots/:botId" },
  { method: "delete", path: "/bots/:botId" },
  { method: "get", path: "/teams" },
  { method: "post", path: "/teams" },
  { method: "get", path: "/teams/:teamId" },
  { method: "patch", path: "/teams/:teamId" },
  { method: "delete", path: "/teams/:teamId" },
  { method: "post", path: "/channels/:channelId/teams/:teamId" },
  { method: "delete", path: "/channels/:channelId/teams/:teamId" },
  { method: "post", path: "/channels/:channelId/bots/:botId/messages" },
  { method: "post", path: "/channels/:channelId/teams/:teamId/messages" },
  { method: "get", path: "/channels/:channelId/bots/:botId/events" },
  { method: "get", path: "/channels/:channelId/teams/:teamId/events" },
  { method: "get", path: "/transcripts/:threadId" },
  { method: "delete", path: "/transcripts/:threadId" },
  { method: "post", path: "/turns/:turnId/interrupt" },
  { method: "post", path: "/approvals/:approvalId" },
  { method: "get", path: "/settings" },
  { method: "patch", path: "/settings" },
  { method: "get", path: "/engines/status" },
  { method: "post", path: "/account/register" },
  { method: "post", path: "/account/login" },
  { method: "post", path: "/account/logout" },
  { method: "post", path: "/account/refresh" },
  { method: "get", path: "/account/session" },
  { method: "get", path: "/sync/status" },
  { method: "get", path: "/sync/policy" },
  { method: "patch", path: "/sync/policy" },
  { method: "post", path: "/sync/run" },
  { method: "post", path: "/sync/cloud-data/delete" },
] as const;

function honoPathToOpenApi(path: string): string {
  return path.replace(/:([A-Za-z]+)/g, "{$1}");
}

type OpenApiSpec = {
  paths: Record<string, Record<string, unknown>>;
};

describe("openapi.json vs Harness routes", () => {
  const dir = dirname(fileURLToPath(import.meta.url));
  const spec = JSON.parse(
    readFileSync(join(dir, "openapi.json"), "utf8"),
  ) as OpenApiSpec;

  it("documents every Harness HTTP route", () => {
    for (const { method, path } of HARNESS_ROUTES) {
      const openApiPath = honoPathToOpenApi(path);
      const op = spec.paths[openApiPath]?.[method];
      expect(op, `${method.toUpperCase()} ${openApiPath}`).toBeDefined();
    }
  });

  it("has no undocumented paths beyond Harness", () => {
    const documented = new Set(
      HARNESS_ROUTES.map(
        (r) => `${r.method} ${honoPathToOpenApi(r.path)}`,
      ),
    );
    for (const [path, ops] of Object.entries(spec.paths)) {
      for (const method of Object.keys(ops)) {
        if (method === "parameters") continue;
        const key = `${method} ${path}`;
        expect(documented.has(key), `extra in spec: ${key}`).toBe(true);
      }
    }
  });
});