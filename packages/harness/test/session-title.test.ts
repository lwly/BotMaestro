import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { AppContext } from "../src/app-context.js";
import { loadConfig } from "../src/config.js";
import { createApp } from "../src/http/server.js";
import { titleFromMessage } from "../src/domain/session-title.js";
import { ensureDataLayout } from "../src/persistence/data-dir.js";
import { ensureSeedData } from "../src/persistence/seed.js";

describe("titleFromMessage 首句摘要", () => {
  it("取首个非空行的第一句，去掉 Markdown 记号", () => {
    expect(titleFromMessage("\n\n**帮我**看下 `src` 的结构。然后再说\n第二行")).toBe("帮我看下 src 的结构");
    expect(titleFromMessage("fix the [login](http://x) bug? thanks")).toBe("fix the login bug");
  });

  it("超长截断并加省略号，纯代码/空文本返回 null", () => {
    expect(titleFromMessage("一".repeat(40))).toBe(`${"一".repeat(24)}…`);
    expect(titleFromMessage("```ts\nconst a = 1;\n```")).toBeNull();
    expect(titleFromMessage("   ")).toBeNull();
  });
});

describe("会话自动标题", () => {
  async function boot() {
    const dataDir = await mkdtemp(join(tmpdir(), "bm-title-"));
    await ensureDataLayout(dataDir);
    await ensureSeedData(dataDir);
    return createApp(await AppContext.create(loadConfig({ dataDir })));
  }
  const json = (body: unknown) => ({
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  const nameOf = async (app: Awaited<ReturnType<typeof boot>>, id: string) =>
    ((await (await app.request(`/sessions/${id}`)).json()) as { session: { name: string } }).session.name;

  it("默认名会话首条消息后改为首句摘要，之后不再变化", async () => {
    const app = await boot();
    const res = await app.request("/projects/work/sessions", json({ targetType: "bot", targetId: "eng" }));
    const { id, name } = (await res.json()) as { id: string; name: string };
    expect(await nameOf(app, id)).toBe(name);

    await app.request(`/sessions/${id}/messages`, json({ text: "梳理一下项目结构。顺便看看测试" }));
    expect(await nameOf(app, id)).toBe("梳理一下项目结构");

    await app.request(`/sessions/${id}/messages`, json({ text: "第二句不应覆盖标题" }));
    expect(await nameOf(app, id)).toBe("梳理一下项目结构");
  });

  it("用户手动命名的会话保持原名", async () => {
    const app = await boot();
    const res = await app.request(
      "/projects/work/sessions",
      json({ targetType: "bot", targetId: "eng", name: "我的排期" }),
    );
    const { id } = (await res.json()) as { id: string };
    await app.request(`/sessions/${id}/messages`, json({ text: "你好" }));
    expect(await nameOf(app, id)).toBe("我的排期");
  });
});

describe("任务执行对象", () => {
  it("新建任务可指定小队作为执行对象，宿主会话 targetType 为 team", async () => {
    const dataDir = await mkdtemp(join(tmpdir(), "bm-task-team-"));
    await ensureDataLayout(dataDir);
    await ensureSeedData(dataDir);
    const app = createApp(await AppContext.create(loadConfig({ dataDir })));
    const res = await app.request("/tasks", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ projectId: "work", title: "小队任务", targetType: "team", targetId: "squad-dev" }),
    });
    expect(res.status).toBe(200);
    const { task } = (await res.json()) as { task: { sessionId: string } };
    const sess = (await (await app.request(`/sessions/${task.sessionId}`)).json()) as {
      session: { targetType: string; targetId: string; name: string };
    };
    expect(sess.session).toMatchObject({ targetType: "team", targetId: "squad-dev", name: "小队任务" });
  });
});
