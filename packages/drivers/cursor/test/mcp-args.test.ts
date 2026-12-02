import { mkdtemp, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import type { TurnContext } from "@botmaestro/driver-core";
import { cursorMcpDocument, prepareCursorMcpArgs } from "../src/mcp-args.js";

const server = {
  id: "docs",
  name: "文档",
  transport: "stdio" as const,
  command: "npx",
  args: ["-y", "docs-mcp"],
  env: { TOKEN: "secret" },
};

describe("cursor mcp args", () => {
  it("writes an overlay mcp.json and passes --add-dir plus --approve-mcps", async () => {
    const dir = await mkdtemp(join(tmpdir(), "bm-cursor-mcp-"));
    const ctx = {
      threadId: "s",
      projectId: "p",
      botId: "b",
      system: "",
      userMessage: "hi",
      cwd: dir,
      mcpServers: [server],
      mcpConfigDir: join(dir, "overlay"),
    } satisfies TurnContext;
    expect(await prepareCursorMcpArgs(ctx)).toEqual([
      "--add-dir",
      join(dir, "overlay"),
      "--approve-mcps",
    ]);
    const raw = await readFile(join(dir, "overlay", ".cursor", "mcp.json"), "utf8");
    expect(JSON.parse(raw)).toEqual(cursorMcpDocument([server]));
    expect(raw).toContain("secret");
  });

  it("adds nothing when the bot has no servers", async () => {
    const ctx = {
      threadId: "s",
      projectId: "p",
      botId: "b",
      system: "",
      userMessage: "hi",
      cwd: "/tmp",
    } satisfies TurnContext;
    expect(await prepareCursorMcpArgs(ctx)).toEqual([]);
  });
});
