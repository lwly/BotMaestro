import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { McpServer } from "@botmaestro/protocol";
import type { TurnContext } from "@botmaestro/driver-core";

/** `qodercn -p --mcp-config <file>` 的文档形状：与通用 .mcp.json 一致。 */
export function qodercnMcpDocument(servers: McpServer[]): {
  mcpServers: Record<string, unknown>;
} {
  const mcpServers: Record<string, unknown> = {};
  for (const server of servers) {
    mcpServers[server.id] = serverEntry(server);
  }
  return { mcpServers };
}

/**
 * 写 overlay 目录并返回 `--mcp-config` 参数；无 MCP 时返回空数组。
 * 不加 `--strict-mcp-config`，用户自己配置的 MCP 仍然生效。
 */
export async function prepareQoderCnMcpArgs(ctx: TurnContext): Promise<string[]> {
  const servers = ctx.mcpServers ?? [];
  if (servers.length === 0 || !ctx.mcpConfigDir) return [];
  const qodercnDir = join(ctx.mcpConfigDir, "qodercn");
  await mkdir(qodercnDir, { recursive: true });
  const file = join(qodercnDir, "mcp.json");
  await writeFile(
    file,
    `${JSON.stringify(qodercnMcpDocument(servers), null, 2)}\n`,
    "utf8",
  );
  return ["--mcp-config", file];
}

function serverEntry(server: McpServer): Record<string, unknown> {
  if (server.transport === "http") {
    const entry: Record<string, unknown> = { type: "http", url: server.url };
    if (server.bearerTokenEnv) {
      entry.headers = {
        Authorization: `Bearer \${env:${server.bearerTokenEnv}}`,
      };
    }
    return entry;
  }
  const entry: Record<string, unknown> = { type: "stdio", command: server.command };
  if (server.args?.length) entry.args = server.args;
  if (server.env && Object.keys(server.env).length > 0) entry.env = server.env;
  return entry;
}
