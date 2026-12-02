import { describe, expect, it } from "vitest";
import { codexMcpConfigArgs } from "../src/mcp-args.js";

describe("codex mcp args", () => {
  it("appends per-invocation -c overrides for stdio and http", () => {
    expect(
      codexMcpConfigArgs([
        {
          id: "docs",
          name: "文档",
          transport: "stdio",
          command: "npx",
          args: ["-y", "docs-mcp"],
          env: { TOKEN: 'a"b' },
        },
        {
          id: "remote",
          name: "远端",
          transport: "http",
          url: "https://example.com/mcp",
          bearerTokenEnv: "MCP_TOKEN",
        },
      ]),
    ).toEqual([
      "-c",
      'mcp_servers.docs.command="npx"',
      "-c",
      'mcp_servers.docs.args=["-y","docs-mcp"]',
      "-c",
      'mcp_servers.docs.env={TOKEN="a\\"b"}',
      "-c",
      'mcp_servers.remote.url="https://example.com/mcp"',
      "-c",
      'mcp_servers.remote.bearer_token_env_var="MCP_TOKEN"',
    ]);
  });

  it("adds nothing when the list is empty", () => {
    expect(codexMcpConfigArgs([])).toEqual([]);
    expect(codexMcpConfigArgs(undefined)).toEqual([]);
  });
});
