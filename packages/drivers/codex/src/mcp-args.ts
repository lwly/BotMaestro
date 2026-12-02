import type { McpServer } from "@botmaestro/protocol";

const ID_RE = /^[A-Za-z_][A-Za-z0-9_]*$/;

/** 只对这一次 `codex exec` 追加 `-c`，不写 `~/.codex/config.toml`。 */
export function codexMcpConfigArgs(servers: McpServer[] | undefined): string[] {
  if (!servers?.length) return [];
  const args: string[] = [];
  for (const server of servers) {
    if (!ID_RE.test(server.id)) continue;
    const key = `mcp_servers.${server.id}`;
    if (server.transport === "http") {
      if (!server.url) continue;
      args.push("-c", `${key}.url=${tomlString(server.url)}`);
      if (server.bearerTokenEnv) {
        args.push(
          "-c",
          `${key}.bearer_token_env_var=${tomlString(server.bearerTokenEnv)}`,
        );
      }
      continue;
    }
    if (!server.command) continue;
    args.push("-c", `${key}.command=${tomlString(server.command)}`);
    if (server.args?.length) {
      args.push("-c", `${key}.args=${tomlArray(server.args)}`);
    }
    if (server.env && Object.keys(server.env).length > 0) {
      args.push("-c", `${key}.env=${tomlInline(server.env)}`);
    }
  }
  return args;
}

function tomlString(value: string): string {
  return `"${value.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;
}

function tomlArray(items: string[]): string {
  return `[${items.map(tomlString).join(",")}]`;
}

function tomlInline(env: Record<string, string>): string {
  const parts = Object.entries(env).map(([key, value]) => {
    const name = ID_RE.test(key) ? key : tomlString(key);
    return `${name}=${tomlString(value)}`;
  });
  return `{${parts.join(",")}}`;
}
