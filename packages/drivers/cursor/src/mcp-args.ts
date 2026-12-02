import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { McpServer } from "@botmaestro/protocol";
import type { TurnContext } from "@botmaestro/driver-core";

/** Cursor 从每个工作区根的 `.cursor/mcp.json` 加载。`--add-dir` 会多一个根。 */
export function cursorMcpDocument(servers: McpServer[]): {
  mcpServers: Record<string, unknown>;
} {
  const mcpServers: Record<string, unknown> = {};
  for (const server of servers) {
    mcpServers[server.id] = serverEntry(server);
  }
  return { mcpServers };
}

export async function prepareCursorMcpArgs(ctx: TurnContext): Promise<string[]> {
  const servers = ctx.mcpServers ?? [];
  if (servers.length === 0 || !ctx.mcpConfigDir) return [];
  const cursorDir = join(ctx.mcpConfigDir, ".cursor");
  await mkdir(cursorDir, { recursive: true });
  await writeFile(
    join(cursorDir, "mcp.json"),
    `${JSON.stringify(cursorMcpDocument(servers), null, 2)}\n`,
    "utf8",
  );
  return ["--add-dir", ctx.mcpConfigDir, "--approve-mcps"];
}

function serverEntry(server: McpServer): Record<string, unknown> {
  if (server.transport === "http") {
    const entry: Record<string, unknown> = { url: server.url };
    if (server.bearerTokenEnv) {
      entry.headers = {
        Authorization: `Bearer \${env:${server.bearerTokenEnv}}`,
      };
    }
    return entry;
  }
  const entry: Record<string, unknown> = { command: server.command };
  if (server.args?.length) entry.args = server.args;
  if (server.env && Object.keys(server.env).length > 0) entry.env = server.env;
  return entry;
}
