import { readFile } from "node:fs/promises";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import type { Session, SessionStatus } from "@botmaestro/protocol";
import { AppContext } from "../src/app-context.js";
import { loadConfig } from "../src/config.js";
import { createApp } from "../src/http/server.js";
import { ensureDataLayout } from "../src/persistence/data-dir.js";
import { ensureSeedData } from "../src/persistence/seed.js";

async function setup() {
  const dataDir = await mkdtemp(join(tmpdir(), "bm-account-"));
  const syncMockDir = await mkdtemp(join(tmpdir(), "bm-account-mock-"));
  await ensureDataLayout(dataDir);
  await ensureSeedData(dataDir);
  const config = loadConfig({ dataDir, syncMode: "mock", syncMockDir });
  const ctx = await AppContext.create(config);
  const app = createApp(ctx);
  return { dataDir, ctx, app };
}

describe("Account register / login / refresh / logout", () => {
  it("registers, logs in, refreshes, logs out; tokens stay out of settings.json", async () => {
    const { dataDir, ctx, app } = await setup();

    const reg = await app.request("/account/register", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        email: "Ada@Example.com",
        password: "password1",
        displayName: "Ada",
      }),
    });
    expect(reg.status).toBe(201);
    const session = (await reg.json()) as Session;
    expect(session.email).toBe("ada@example.com");
    expect(session.displayName).toBe("Ada");
    expect(session.accessToken.length).toBeGreaterThan(10);
    expect(ctx.account.getAccessToken()).toBe(session.accessToken);

    const statusRes = await app.request("/account/session");
    expect(statusRes.status).toBe(200);
    const status = (await statusRes.json()) as SessionStatus;
    expect(status.authenticated).toBe(true);
    expect(status.session?.email).toBe("ada@example.com");

    const dup = await app.request("/account/register", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        email: "ada@example.com",
        password: "password1",
      }),
    });
    expect(dup.status).toBe(409);

    await app.request("/account/logout", { method: "POST" });
    expect(ctx.account.getAccessToken()).toBeNull();
    const loggedOut = (await (
      await app.request("/account/session")
    ).json()) as SessionStatus;
    expect(loggedOut).toEqual({ authenticated: false, session: null });

    const bad = await app.request("/account/login", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        email: "ada@example.com",
        password: "wrongpass",
      }),
    });
    expect(bad.status).toBe(401);

    const login = await app.request("/account/login", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        email: "ada@example.com",
        password: "password1",
      }),
    });
    expect(login.status).toBe(200);
    const loggedIn = (await login.json()) as Session;

    const refreshed = await app.request("/account/refresh", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ refreshToken: loggedIn.refreshToken }),
    });
    expect(refreshed.status).toBe(200);
    const next = (await refreshed.json()) as Session;
    expect(next.accessToken).not.toBe(loggedIn.accessToken);
    expect(next.refreshToken).not.toBe(loggedIn.refreshToken);

    // settings.json must not contain tokens
    let settingsRaw = "{}";
    try {
      settingsRaw = await readFile(join(dataDir, "settings.json"), "utf8");
    } catch {
      /* may be absent */
    }
    expect(settingsRaw).not.toContain(next.accessToken);
    expect(settingsRaw).not.toContain(next.refreshToken);

    // session blob is encrypted (not plaintext JSON with tokens)
    const enc = await readFile(join(dataDir, "account", "session.enc"));
    expect(enc.toString("utf8")).not.toContain(next.accessToken);

    // unauthenticated chat path still works (v1.0 compatible)
    await app.request("/account/logout", { method: "POST" });
    const projects = await app.request("/projects");
    expect(projects.status).toBe(200);
  });

  it("rejects invalid login body with Chinese validation message", async () => {
    const { app } = await setup();
    const res = await app.request("/account/login", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ email: "bad", password: "short" }),
    });
    expect(res.status).toBe(400);
    const body = (await res.json()) as { error: { message: string } };
    expect(body.error.message).toMatch(/邮箱|密码/);
  });
});
