import { createServer, type Server } from "node:http";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { RuntimeEvent } from "@botmaestro/protocol";
import { DeepSeekApiDriver, deepseekChatBody } from "../src/api-driver.js";

/** 最小 SSE mock：按脚本逐条下发 chunk。 */
function startMockServer(script: string[]): Promise<{ server: Server; port: number }> {
  return new Promise((resolve) => {
    const server = createServer((req, res) => {
      res.writeHead(200, {
        "Content-Type": "text/event-stream",
        "Cache-Control": "no-cache",
      });
      let i = 0;
      const tick = () => {
        if (i >= script.length) {
          res.write("data: [DONE]\n\n");
          res.end();
          return;
        }
        res.write(`data: ${script[i]}\n\n`);
        i += 1;
        setTimeout(tick, 5);
      };
      tick();
    });
    server.listen(0, "127.0.0.1", () => {
      const addr = server.address();
      const port = typeof addr === "object" && addr ? addr.port : 0;
      resolve({ server, port });
    });
  });
}

const baseCtx = {
  threadId: "s1",
  projectId: "p1",
  botId: "b1",
  system: "你是测试助手",
  userMessage: "打个招呼",
  cwd: process.cwd(),
};

describe("DeepSeek chat body", () => {
  it("keeps skill text and drops mcp servers", () => {
    const body = deepseekChatBody(
      {
        ...baseCtx,
        system: "技能：只读审查",
        mcpServers: [
          {
            id: "docs",
            name: "文档",
            transport: "stdio",
            command: "secret-mcp-bin",
          },
        ],
      },
      "deepseek-chat",
    );
    const encoded = JSON.stringify(body);
    expect(encoded).toContain("只读审查");
    expect(encoded).not.toContain("secret-mcp-bin");
    expect(body).not.toHaveProperty("mcpServers");
  });
});

describe("DeepSeekApiDriver.startTurn（mock SSE 服务）", () => {
  let server: Server;
  let prevKey: string | undefined;
  let prevBase: string | undefined;

  beforeAll(async () => {
    const started = await startMockServer([
      JSON.stringify({ choices: [{ delta: { content: "你好" } }] }),
      JSON.stringify({ choices: [{ delta: { content: "，世界" } }] }),
      JSON.stringify({ choices: [{ delta: {}, finish_reason: "stop" }] }),
    ]);
    server = started.server;
    prevKey = process.env.DEEPSEEK_API_KEY;
    prevBase = process.env.BOTMAESTRO_DEEPSEEK_BASE_URL;
    process.env.DEEPSEEK_API_KEY = "sk-test";
    process.env.BOTMAESTRO_DEEPSEEK_BASE_URL = `http://127.0.0.1:${started.port}`;
  });

  afterAll(() => {
    if (prevKey === undefined) delete process.env.DEEPSEEK_API_KEY;
    else process.env.DEEPSEEK_API_KEY = prevKey;
    if (prevBase === undefined) delete process.env.BOTMAESTRO_DEEPSEEK_BASE_URL;
    else process.env.BOTMAESTRO_DEEPSEEK_BASE_URL = prevBase;
    server.close();
  });

  function collect(driver: DeepSeekApiDriver): Promise<RuntimeEvent[]> {
    return new Promise((resolve) => {
      const events: RuntimeEvent[] = [];
      void driver
        .startTurn(baseCtx, (ev) => {
          events.push(ev);
          if (ev.type === "turn.completed" || ev.type === "turn.failed") {
            resolve(events);
          }
        })
        .catch(() => resolve(events));
    });
  }

  it("流式产出 message.delta 并以 turn.completed 收尾", async () => {
    const events = await collect(new DeepSeekApiDriver());
    const types = events.map((e) => e.type);
    expect(types[0]).toBe("turn.started");
    expect(types[types.length - 1]).toBe("turn.completed");
    const text = events
      .filter((e) => e.type === "message.delta")
      .map((e) => (e as { delta: string }).delta)
      .join("");
    expect(text).toBe("你好，世界");
  });

  it("请求体携带 system/history/model", async () => {
    let captured = "";
    const probeServer = createServer((req, res) => {
      let body = "";
      req.on("data", (c: Buffer) => (body += c.toString()));
      req.on("end", () => {
        captured = body;
        res.writeHead(200, { "Content-Type": "text/event-stream" });
        res.write("data: [DONE]\n\n");
        res.end();
      });
    });
    await new Promise<void>((r) => probeServer.listen(0, "127.0.0.1", r));
    const addr = probeServer.address();
    const port = typeof addr === "object" && addr ? addr.port : 0;
    const prev = process.env.BOTMAESTRO_DEEPSEEK_BASE_URL;
    process.env.BOTMAESTRO_DEEPSEEK_BASE_URL = `http://127.0.0.1:${port}`;
    try {
      const events = await collect(
        new DeepSeekApiDriver(),
      );
      expect(events[events.length - 1]?.type).toBe("turn.completed");
      const parsed = JSON.parse(captured) as {
        model: string;
        messages: Array<{ role: string; content: string }>;
      };
      expect(parsed.model).toBe("deepseek-chat");
      expect(parsed.messages[0]).toEqual({
        role: "system",
        content: "你是测试助手",
      });
      expect(parsed.messages.at(-1)?.role).toBe("user");
    } finally {
      if (prev === undefined) delete process.env.BOTMAESTRO_DEEPSEEK_BASE_URL;
      else process.env.BOTMAESTRO_DEEPSEEK_BASE_URL = prev;
      probeServer.close();
    }
  });
});

describe("DeepSeekApiDriver 未配置 Key", () => {
  it("probe → installed:false + 中文提示；startTurn → engine.unavailable + turn.failed", async () => {
    const prevKey = process.env.DEEPSEEK_API_KEY;
    delete process.env.DEEPSEEK_API_KEY;
    try {
      const driver = new DeepSeekApiDriver();
      const probe = await driver.probe();
      expect(probe.installed).toBe(false);
      expect(probe.detail).toContain("DEEPSEEK_API_KEY");

      const events: RuntimeEvent[] = [];
      await driver.startTurn(baseCtx, (ev) => events.push(ev));
      expect(events.map((e) => e.type)).toEqual([
        "turn.started",
        "engine.unavailable",
        "turn.failed",
      ]);
      const failed = events.at(-1) as { code: string };
      expect(failed.code).toBe("ENGINE_UNAVAILABLE");
    } finally {
      if (prevKey !== undefined) process.env.DEEPSEEK_API_KEY = prevKey;
    }
  });
});
