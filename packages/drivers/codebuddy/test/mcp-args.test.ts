import { mkdtemp, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import type { TurnContext } from "@botmaestro/driver-core";
import { prepareCodeBuddyMcpArgs } from "../src/mcp-args.js";

describe("codebuddy mcp args", () => {
  it("writes a config file and passes --mcp-config without strict mode", async () => {
    const dir = await mkdtemp(join(tmpdir(), "bm-cb-mcp-"));
    const ctx = {
      threadId: "s",
      projectId: "p",
      botId: "b",
      system: "技能正文",
      userMessage: "hi",
      cwd: dir,
      mcpServers: [
        {
          id: "remote",
          name: "远端",
          transport: "http",
          url: "https://example.com/mcp",
          bearerTokenEnv: "MCP_TOKEN",
        },
      ],
      mcpConfigDir: dir,
    } satisfies TurnContext;
    const args = await prepareCodeBuddyMcpArgs(ctx);
    expect(args[0]).toBe("--mcp-config");
    expect(args.join(" ")).not.toContain("--strict-mcp-config");
    const raw = JSON.parse(await readFile(args[1]!, "utf8")) as {
      mcpServers: Record<string, { type?: string; url?: string }>;
    };
    expect(raw.mcpServers.remote).toMatchObject({
      type: "http",
      url: "https://example.com/mcp",
    });
  });
});
