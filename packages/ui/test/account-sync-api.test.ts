import { afterEach, describe, expect, it, vi } from "vitest";
import {
  SYNC_COMING_SOON,
  fetchSessionStatus,
  fetchSyncStatus,
  loginAccount,
  logoutAccount,
  patchSyncPolicy,
  registerAccount,
  runSync,
} from "../src/api.js";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("account/sync API client", () => {
  it("account + sync call HTTP (sync no longer stubbed)", async () => {
    expect(SYNC_COMING_SOON).toBe(false);

    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo) => {
        const url = String(input);
        if (url.endsWith("/account/session")) {
          return new Response(
            JSON.stringify({ authenticated: false, session: null }),
            { status: 200, headers: { "content-type": "application/json" } },
          );
        }
        if (url.endsWith("/sync/status")) {
          return new Response(
            JSON.stringify({
              phase: "logged_out",
              lastSyncedAt: null,
              lastError: null,
              policy: {
                paused: false,
                syncWorkspaceMeta: true,
                transcript: "off",
                clientEncryptTranscript: false,
              },
              backend: { mode: "mock" },
            }),
            { status: 200, headers: { "content-type": "application/json" } },
          );
        }
        throw new Error(`unexpected fetch: ${url}`);
      }),
    );

    const session = await fetchSessionStatus();
    expect(session).toEqual({ authenticated: false, session: null });

    const status = await fetchSyncStatus();
    expect(status.phase).toBe("logged_out");
    expect(status.policy.transcript).toBe("off");
  });

  it("login / register / logout / sync policy hit harness routes", async () => {
    const fetchMock = vi.fn(async (input: RequestInfo, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith("/account/login") && init?.method === "POST") {
        return new Response(
          JSON.stringify({
            userId: "u1",
            email: "a@b.co",
            accessToken: "at",
            refreshToken: "rt",
            expiresAt: "2026-11-25T12:00:00.000Z",
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }
      if (url.endsWith("/account/register") && init?.method === "POST") {
        return new Response(
          JSON.stringify({
            userId: "u2",
            email: "c@d.co",
            accessToken: "at2",
            refreshToken: "rt2",
            expiresAt: "2026-11-25T12:00:00.000Z",
          }),
          { status: 201, headers: { "content-type": "application/json" } },
        );
      }
      if (url.endsWith("/account/logout") && init?.method === "POST") {
        return new Response(JSON.stringify({ ok: true }), { status: 200 });
      }
      if (url.endsWith("/sync/policy") && init?.method === "PATCH") {
        return new Response(
          JSON.stringify({
            phase: "paused",
            lastSyncedAt: null,
            lastError: null,
            policy: {
              paused: true,
              syncWorkspaceMeta: true,
              transcript: "off",
              clientEncryptTranscript: false,
            },
            backend: { mode: "mock" },
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }
      if (url.endsWith("/sync/run") && init?.method === "POST") {
        return new Response(
          JSON.stringify({ accepted: true, phase: "syncing" }),
          { status: 202, headers: { "content-type": "application/json" } },
        );
      }
      throw new Error(`unexpected fetch: ${url}`);
    });
    vi.stubGlobal("fetch", fetchMock);

    const loggedIn = await loginAccount({
      email: "a@b.co",
      password: "password1",
    });
    expect(loggedIn.email).toBe("a@b.co");

    const registered = await registerAccount({
      email: "c@d.co",
      password: "password1",
    });
    expect(registered.userId).toBe("u2");

    await logoutAccount();

    const patched = await patchSyncPolicy({ paused: true });
    expect(patched.phase).toBe("paused");

    const run = await runSync("both");
    expect(run.accepted).toBe(true);
  });

  it("surfaces Chinese error from harness", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        new Response(
          JSON.stringify({
            error: { code: "UNAUTHORIZED", message: "邮箱或密码错误" },
          }),
          { status: 401, headers: { "content-type": "application/json" } },
        ),
      ),
    );
    await expect(
      loginAccount({ email: "a@b.co", password: "password1" }),
    ).rejects.toThrow("邮箱或密码错误");
  });
});
