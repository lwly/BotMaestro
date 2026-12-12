import { randomBytes } from "node:crypto";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { existsSync } from "node:fs";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import type { Session } from "@botmaestro/protocol";
import { AppContext } from "../src/app-context.js";
import { loadConfig } from "../src/config.js";
import { createApp } from "../src/http/server.js";
import { ensureSeedData } from "../src/persistence/seed.js";
import { ensureDataLayout } from "../src/persistence/data-dir.js";
import { normalizeRemoteBaseUrl } from "../src/services/remote-url.js";
import type { CloudWorkspace, SyncEntity } from "../src/services/sync/types.js";

const EMAIL = "remote@example.com";
const PASSWORD = "test-password-123";

interface RemoteHarness {
  baseUrl: string;
  close: () => Promise<void>;
  workspaces: Map<string, CloudWorkspace>;
  authorizationSeen: string | null;
}

async function startRemote(): Promise<RemoteHarness> {
  const users = new Map<string, { userId: string; password: string; displayName?: string }>();
  const refreshUsers = new Map<string, string>();
  const tokenUsers = new Map<string, string>();
  const workspaces = new Map<string, CloudWorkspace>();
  let authorizationSeen: string | null = null;
  let issued = 0;

  const issue = (userId: string, email: string, displayName?: string): Session => {
    const accessToken = randomBytes(18).toString("base64url");
    const refreshToken = randomBytes(18).toString("base64url");
    tokenUsers.set(accessToken, userId);
    refreshUsers.set(refreshToken, userId);
    issued += 1;
    return {
      userId,
      email,
      ...(displayName ? { displayName } : {}),
      accessToken,
      refreshToken,
      // 首张 access token 立即过期，覆盖同步前自动 refresh 的路径
      expiresAt: new Date(Date.now() + (issued === 1 ? -1_000 : 60_000)).toISOString(),
    };
  };
  const send = (res: ServerResponse, status: number, body: unknown) => {
    res.writeHead(status, { "content-type": "application/json" });
    res.end(JSON.stringify(body));
  };

  const server: Server = createServer(async (req, res) => {
    try {
      const url = new URL(req.url ?? "/", "http://remote.test");
      const body = req.method === "GET" || req.method === "DELETE" ? {} : await readJson(req);
      if (url.pathname === "/account/register" && req.method === "POST") {
        const email = String(body.email ?? "").toLowerCase();
        if (users.has(email)) return send(res, 409, { error: { message: "该邮箱已注册" } });
        const userId = `usr_remote_${users.size + 1}`;
        users.set(email, {
          userId,
          password: String(body.password ?? ""),
          ...(body.displayName ? { displayName: String(body.displayName) } : {}),
        });
        return send(res, 201, issue(userId, email, body.displayName ? String(body.displayName) : undefined));
      }
      if (url.pathname === "/account/login" && req.method === "POST") {
        const email = String(body.email ?? "").toLowerCase();
        const user = users.get(email);
        if (!user || user.password !== body.password) {
          return send(res, 401, { error: { message: "邮箱或密码错误" } });
        }
        return send(res, 200, issue(user.userId, email, user.displayName));
      }
      if (url.pathname === "/account/refresh" && req.method === "POST") {
        const userId = refreshUsers.get(String(body.refreshToken ?? ""));
        const entry = [...users.entries()].find(([, u]) => u.userId === userId);
        if (!userId || !entry) return send(res, 401, { error: { message: "登录已失效" } });
        return send(res, 200, issue(userId, entry[0], entry[1].displayName));
      }
      if (url.pathname === "/account/logout" && req.method === "POST") {
        refreshUsers.delete(String(body.refreshToken ?? ""));
        return send(res, 200, { ok: true });
      }
      if (url.pathname === "/sync/workspace") {
        authorizationSeen = req.headers.authorization ?? null;
        const token = authorizationSeen?.replace(/^Bearer /, "") ?? "";
        const userId = tokenUsers.get(token);
        if (!userId) return send(res, 401, { error: { message: "未授权" } });
        if (req.method === "GET") {
          const workspace = workspaces.get(userId);
          return workspace
            ? send(res, 200, workspace)
            : send(res, 404, { error: { message: "not found" } });
        }
        if (req.method === "PUT") {
          const workspace: CloudWorkspace = {
            version: 1,
            userId,
            entities: Array.isArray(body.entities) ? body.entities as SyncEntity[] : [],
            updatedAt: new Date().toISOString(),
          };
          workspaces.set(userId, workspace);
          return send(res, 200, workspace);
        }
        if (req.method === "DELETE") {
          workspaces.delete(userId);
          return send(res, 200, { deleted: true });
        }
      }
      return send(res, 404, { error: { message: "not found" } });
    } catch (err) {
      return send(res, 500, { error: { message: err instanceof Error ? err.message : "error" } });
    }
  });

  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("remote test server 无端口");
  return {
    baseUrl: `http://127.0.0.1:${address.port}`,
    workspaces,
    get authorizationSeen() {
      return authorizationSeen;
    },
    close: () =>
      new Promise((resolve, reject) => {
        server.close((err) => (err ? reject(err) : resolve()));
      }),
  };
}

async function readJson(req: IncomingMessage): Promise<Record<string, unknown>> {
  let raw = "";
  for await (const chunk of req) raw += chunk;
  return raw ? JSON.parse(raw) as Record<string, unknown> : {};
}

describe("remote account/sync backend", () => {
  it("remote 模式通过真实 HTTP 注册、鉴权并推送 workspace，不再写 mock 目录", async () => {
    const remote = await startRemote();
    try {
      const dataDir = await mkdtemp(join(tmpdir(), "bm-sync-remote-"));
      const mockParent = await mkdtemp(join(tmpdir(), "bm-sync-remote-mock-"));
      const mockDir = join(mockParent, "mock");
      await ensureDataLayout(dataDir);
      await ensureSeedData(dataDir);
      const ctx = await AppContext.create(
        loadConfig({
          dataDir,
          syncMode: "remote",
          syncBaseUrl: remote.baseUrl,
          syncMockDir: mockDir,
        }),
      );
      const app = createApp(ctx);

      const reg = await app.request("/account/register", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ email: EMAIL, password: PASSWORD, displayName: "远程" }),
      });
      expect(reg.status).toBe(201);
      const session = (await reg.json()) as Session;

      await ctx.sync.runNow("push");
      expect(ctx.sync.getStatus().lastError).toBeNull();
      expect(remote.authorizationSeen).toMatch(/^Bearer /);
      expect(remote.authorizationSeen).not.toBe(`Bearer ${session.accessToken}`);
      expect(remote.authorizationSeen).toBe(
        `Bearer ${ctx.account.getSessionStatus().session!.accessToken}`,
      );
      const cloud = remote.workspaces.get(session.userId);
      expect(cloud).toBeTruthy();
      expect(new Set(cloud!.entities.map((e) => e.kind))).toEqual(
        new Set(["bot", "team", "project", "session"]),
      );
      expect(existsSync(mockDir)).toBe(false);

      await ctx.sync.deleteCloudData({ keepLocal: true });
      expect(remote.workspaces.has(session.userId)).toBe(false);
      await ctx.shutdown();
    } finally {
      await remote.close();
    }
  });

  it("非本机 http remote 地址直接拒绝", () => {
    expect(() => normalizeRemoteBaseUrl("http://sync.example.com")).toThrow(/HTTPS/);
    expect(normalizeRemoteBaseUrl("https://sync.example.com/")).toBe("https://sync.example.com");
  });
});
