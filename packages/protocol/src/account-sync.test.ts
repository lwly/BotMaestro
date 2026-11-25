import { describe, expect, it } from "vitest";
import {
  DeleteCloudDataRequestSchema,
  LoginRequestSchema,
  RefreshRequestSchema,
  RegisterRequestSchema,
  SessionSchema,
  SessionStatusSchema,
  SyncPolicySchema,
  SyncRunRequestSchema,
  SyncStatusSchema,
} from "./account-sync.js";

describe("Account / Sync DTOs", () => {
  it("parses login with optional verification code placeholder", () => {
    const base = LoginRequestSchema.parse({
      email: "user@example.com",
      password: "secretpass",
    });
    expect(base.code).toBeUndefined();

    const withCode = LoginRequestSchema.parse({
      email: "user@example.com",
      password: "secretpass",
      code: "123456",
    });
    expect(withCode.code).toBe("123456");
  });

  it("rejects short password and invalid email", () => {
    expect(() =>
      LoginRequestSchema.parse({ email: "bad", password: "secretpass" }),
    ).toThrow();
    expect(() =>
      LoginRequestSchema.parse({
        email: "user@example.com",
        password: "short",
      }),
    ).toThrow();
  });

  it("parses register and session", () => {
    const reg = RegisterRequestSchema.parse({
      email: "a@b.co",
      password: "password1",
      displayName: "Ada",
    });
    expect(reg.displayName).toBe("Ada");

    const session = SessionSchema.parse({
      userId: "u1",
      email: "a@b.co",
      accessToken: "at",
      refreshToken: "rt",
      expiresAt: "2026-11-24T12:00:00.000Z",
    });
    expect(session.userId).toBe("u1");

    const loggedOut = SessionStatusSchema.parse({
      authenticated: false,
      session: null,
    });
    expect(loggedOut.authenticated).toBe(false);
  });

  it("parses refresh request", () => {
    const body = RefreshRequestSchema.parse({ refreshToken: "rt-1" });
    expect(body.refreshToken).toBe("rt-1");
  });

  it("applies SyncPolicy defaults (transcript off, client encrypt off)", () => {
    const policy = SyncPolicySchema.parse({});
    expect(policy.paused).toBe(false);
    expect(policy.syncWorkspaceMeta).toBe(true);
    expect(policy.transcript).toBe("off");
    expect(policy.clientEncryptTranscript).toBe(false);
  });

  it("parses SyncStatus and sync run / delete cloud payloads", () => {
    const status = SyncStatusSchema.parse({
      phase: "logged_out",
      lastSyncedAt: null,
      lastError: null,
      policy: {},
      backend: { mode: "mock" },
    });
    expect(status.phase).toBe("logged_out");
    expect(status.policy.transcript).toBe("off");

    const run = SyncRunRequestSchema.parse({});
    expect(run.direction).toBe("both");

    const del = DeleteCloudDataRequestSchema.parse({});
    expect(del.keepLocal).toBe(true);
  });
});
