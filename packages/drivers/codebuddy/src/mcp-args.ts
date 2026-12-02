import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { McpServer } from "@botmaestro/protocol";
import type { TurnContext } from "@botmaestro/driver-core";

/** 追加 `--mcp-config`，不用 `--strict-mcp-config`，项目里原有的服务器还在。 */
export function codeBuddyMcpDocument(servers: McpServer[]): {
  mcpServers: Record<string, unknown>;
} {
  const mcpServers: Record<string, unknown> = {};
  for (const server of servers) {
    mcpServers[server.id] = serverEntry(server);
  }
  return { mcpServers };
}

export async function prepareCodeBuddyMcpArgs(ctx: TurnContext): Promise<string[]> {
  const servers = ctx.mcpServers ?? [];
  if (servers.length === 0 || !ctx.mcpConfigDir) return [];
  await mkdir(ctx.mcpConfigDir, { recursive: true });
  const file = join(ctx.mcpConfigDir, "codebuddy-mcp.json");
  await writeFile(
    file,
    `${JSON.stringify(codeBuddyMcpDocument(servers), null, 2)}\n`,
    "utf8",
  );
  return ["--mcp-config", file];
}

function serverEntry(server: McpServer): Record<string, unknown> {
  if (server.transport === "http") {
    const entry: Record<string, unknown> = { type: "http", url: server.url };
    if (server.bearerTokenEnv) {
      entry.headers = { Authorization: `Bearer \${${server.bearerTokenEnv}}` };
    }
    return entry;
  }
  const entry: Record<string, unknown> = { command: server.command };
  if (server.args?.length) entry.args = server.args;
  if (server.env && Object.keys(server.env).length > 0) entry.env = server.env;
  return entry;
}
