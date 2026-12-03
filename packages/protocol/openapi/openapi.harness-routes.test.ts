import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

/** Mirrors `packages/harness/src/http/routes/*` (Hono path style `:param`). */
const HARNESS_ROUTES = [
  { method: "get", path: "/openapi.json" },
  { method: "get", path: "/health" },
  { method: "get", path: "/projects" },
  { method: "post", path: "/projects" },
  { method: "get", path: "/projects/:projectId" },
  { method: "patch", path: "/projects/:projectId" },
  { method: "delete", path: "/projects/:projectId" },
  { method: "get", path: "/projects/:projectId/sessions" },
  { method: "post", path: "/projects/:projectId/sessions" },
  { method: "get", path: "/sessions/:sessionId" },
  { method: "patch", path: "/sessions/:sessionId" },
  { method: "delete", path: "/sessions/:sessionId" },
  { method: "post", path: "/sessions/:sessionId/messages" },
  { method: "get", path: "/sessions/:sessionId/undelivered" },
  { method: "post", path: "/sessions/:sessionId/undelivered/:ref/retry" },
  { method: "post", path: "/sessions/:sessionId/steer" },
  { method: "get", path: "/tasks" },
  { method: "post", path: "/tasks" },
  { method: "get", path: "/tasks/:taskId" },
  { method: "post", path: "/tasks/:taskId/moves" },
  { method: "post", path: "/tasks/:taskId/start" },
  { method: "post", path: "/tasks/:taskId/review" },
  { method: "post", path: "/tasks/:taskId/discard" },
  { method: "get", path: "/schedules" },
  { method: "post", path: "/schedules" },
  { method: "patch", path: "/schedules/:scheduleId" },
  { method: "delete", path: "/schedules/:scheduleId" },
  { method: "get", path: "/sessions/:sessionId/events" },
  { method: "get", path: "/bots" },
  { method: "post", path: "/bots" },
  { method: "get", path: "/bots/:botId" },
  { method: "patch", path: "/bots/:botId" },
  { method: "delete", path: "/bots/:botId" },
  { method: "get", path: "/bots/:botId/impact" },
  { method: "get", path: "/skills" },
  { method: "post", path: "/skills" },
  { method: "delete", path: "/skills/:skillId" },
  { method: "get", path: "/mcp-servers" },
  { method: "post", path: "/mcp-servers" },
  { method: "patch", path: "/mcp-servers/:serverId" },
  { method: "delete", path: "/mcp-servers/:serverId" },
  { method: "get", path: "/teams" },
  { method: "post", path: "/teams" },
  { method: "get", path: "/teams/:teamId" },
  { method: "patch", path: "/teams/:teamId" },
  { method: "delete", path: "/teams/:teamId" },
  { method: "get", path: "/teams/:teamId/impact" },
  { method: "get", path: "/transcripts/:threadId" },
  { method: "delete", path: "/transcripts/:threadId" },
  { method: "post", path: "/turns/:turnId/interrupt" },
  { method: "post", path: "/approvals/:approvalId" },
  { method: "get", path: "/settings" },
  { method: "patch", path: "/settings" },
  { method: "get", path: "/mobile/devices" },
  { method: "patch", path: "/mobile/devices/:deviceId" },
  { method: "delete", path: "/mobile/devices/:deviceId" },
  { method: "get", path: "/engines/status" },
  { method: "get", path: "/engines/usage" },
  { method: "post", path: "/engines/usage/refresh" },
  { method: "get", path: "/engines/usage/stream" },
  { method: "get", path: "/engines/:engineId/accounts" },
  { method: "post", path: "/engines/:engineId/accounts" },
  { method: "delete", path: "/engines/:engineId/accounts/:accountId" },
  { method: "post", path: "/engines/:engineId/accounts/:accountId/login" },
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
