import { afterEach, describe, expect, it, vi } from "vitest";
import {
  SYNC_COMING_SOON,
  fetchSessionStatus,
  fetchSyncStatus,
  loginAccount,
  logoutAccount,
  patchSyncPolicy,
  registerAccount,
} from "../src/api.js";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("account/sync API client", () => {
  it("keeps sync as coming-soon; account calls HTTP", async () => {
    expect(SYNC_COMING_SOON).toBe(true);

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
        throw new Error(`unexpected fetch: ${url}`);
      }),
    );

    const session = await fetchSessionStatus();
    expect(session).toEqual({ authenticated: false, session: null });
  });

  it("returns logged_out sync status with default policy", async () => {
    const status = await fetchSyncStatus();
    expect(status.phase).toBe("logged_out");
    expect(status.policy.transcript).toBe("off");
    expect(status.policy.clientEncryptTranscript).toBe(false);
  });

  it("login / register / logout hit account routes; sync patch still stubbed", async () => {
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

    await expect(patchSyncPolicy({ paused: true })).rejects.toThrow(
      /即将推出/,
    );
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
