import { mkdtemp, mkdir, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { newSessionId, type SessionMeta } from "@botmaestro/protocol";
import { AppContext } from "../src/app-context.js";
import { loadConfig } from "../src/config.js";
import { Registry } from "../src/domain/registry.js";
import {
  SKILL_BODY_CAP,
  parseSkillMarkdown,
  renderSkillPrompt,
} from "../src/domain/skill-text.js";
import { buildBotSessionTurnContext } from "../src/domain/turn-context.js";
import { createApp } from "../src/http/server.js";
import { ensureDataLayout } from "../src/persistence/data-dir.js";
import { ensureSeedData } from "../src/persistence/seed.js";

const SKILL_MD = `---
name: review
description: 审查改动
---

先看 diff，再写结论。
`;

const EXTRA_SKILL_MD = `---
name: notes
description: 这一轮的补充
---

先列出风险。
`;

describe("skill markdown", () => {
  it("reads name, description, and body", () => {
    expect(parseSkillMarkdown(SKILL_MD)).toEqual({
      name: "review",
      description: "审查改动",
      body: "先看 diff，再写结论。",
    });
  });

  it("rejects a file without frontmatter name", () => {
    expect(parseSkillMarkdown("# just markdown")).toBeNull();
  });

  it("truncates a long body and keeps the path", () => {
    const text = renderSkillPrompt([
      {
        name: "long",
        description: "很长",
        body: "x".repeat(SKILL_BODY_CAP + 20),
        filePath: "/skills/long/SKILL.md",
      },
    ]);
    expect(text).toContain("正文已截断");
    expect(text).toContain("/skills/long/SKILL.md");
    expect(text).not.toContain("x".repeat(SKILL_BODY_CAP + 1));
  });
});

describe("skills and mcp http", () => {
  it("adds a skill directory, skips a missing one on the turn, and stores mcp without putting it on the bot file as env", async () => {
    const dataDir = await mkdtemp(join(tmpdir(), "bm-cap-"));
    await ensureDataLayout(dataDir);
    await ensureSeedData(dataDir);
    const skillDir = join(dataDir, "demo-skill");
    await mkdir(skillDir);
    await writeFile(join(skillDir, "SKILL.md"), SKILL_MD);
    const extraDir = join(dataDir, "extra-skill");
    await mkdir(extraDir);
    await writeFile(join(extraDir, "SKILL.md"), EXTRA_SKILL_MD);

    const ctx = await AppContext.create(loadConfig({ dataDir }));
    const app = createApp(ctx);

    const missing = await app.request("/skills", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ path: join(dataDir, "nope") }),
    });
    expect(missing.status).toBe(400);

    const created = await app.request("/skills", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ path: skillDir }),
    });
    expect(created.status).toBe(201);
    const skill = (await created.json()) as { id: string; name: string };
    expect(skill.name).toBe("review");

    const extraCreated = await app.request("/skills", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ path: extraDir }),
    });
    expect(extraCreated.status).toBe(201);
    const extraSkill = (await extraCreated.json()) as { id: string };

    const mcp = await app.request("/mcp-servers", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        id: "local_docs",
        name: "文档",
        transport: "stdio",
        command: "npx",
        args: ["-y", "docs-mcp"],
        env: { TOKEN: "secret" },
      }),
    });
    expect(mcp.status).toBe(201);

    const messageMcp = await app.request("/mcp-servers", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        id: "from_message",
        name: "这一轮",
        transport: "stdio",
        command: "echo",
      }),
    });
    expect(messageMcp.status).toBe(201);

    const bare = await app.request("/mcp-servers", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ id: "empty", name: "空", transport: "stdio" }),
    });
    expect(bare.status).toBe(400);

    const bot = ctx.registry.getBot("eng");
    expect(bot).toBeTruthy();
    await ctx.registry.patchBot(dataDir, bot!.id, {
      skillIds: [skill.id, "missing-skill"],
      mcpServerIds: ["local_docs", "gone"],
    });

    const registry = await Registry.load(dataDir);
    const session: SessionMeta = {
      id: newSessionId(),
      projectId: "work",
      targetType: "bot",
      targetId: bot!.id,
      name: "t",
      createdAt: "2026-01-01T00:00:00.000Z",
      pinned: false,
      archived: false,
    };
    const caps = await ctx.capabilities.snapshot();
    const turn = buildBotSessionTurnContext(registry, session, "hi", caps, {
      skillIds: [extraSkill.id, skill.id],
      mcpServerIds: ["from_message", "local_docs"],
    });
    expect(turn.system).toContain("### review");
    expect(turn.system).toContain("先看 diff");
    expect(turn.system).toContain("### notes");
    expect(turn.system).toContain("先列出风险");
    expect(turn.system).not.toContain("missing-skill");
    expect(turn.mcpServers?.map((server) => server.id)).toEqual([
      "local_docs",
      "from_message",
    ]);
    expect(JSON.stringify(registry.getBot(bot!.id))).not.toContain("secret");
    expect(turn.mcpServers?.[0]?.env?.TOKEN).toBe("secret");

    await ctx.registry.patchBot(dataDir, bot!.id, { engine: "deepseek" });
    const deepseek = buildBotSessionTurnContext(
      await Registry.load(dataDir),
      session,
      "hi",
      caps,
      { skillIds: [extraSkill.id], mcpServerIds: ["from_message"] },
    );
    expect(deepseek.mcpServers).toBeUndefined();
    expect(deepseek.system).toContain("### notes");
  });
});
