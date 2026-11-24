import { describe, expect, it } from "vitest";
import {
  ACCOUNT_SYNC_COMING_SOON,
  fetchSessionStatus,
  fetchSyncStatus,
  loginAccount,
  patchSyncPolicy,
} from "../src/api.js";

describe("account/sync API placeholders", () => {
  it("exposes coming-soon flag and logged-out session", async () => {
    expect(ACCOUNT_SYNC_COMING_SOON).toBe(true);
    const session = await fetchSessionStatus();
    expect(session).toEqual({ authenticated: false, session: null });
  });

  it("returns logged_out sync status with default policy", async () => {
    const status = await fetchSyncStatus();
    expect(status.phase).toBe("logged_out");
    expect(status.policy.transcript).toBe("off");
    expect(status.policy.clientEncryptTranscript).toBe(false);
  });

  it("login / patchSyncPolicy throw until M5 wires HTTP", async () => {
    await expect(
      loginAccount({ email: "a@b.co", password: "password1" }),
    ).rejects.toThrow(/即将推出/);
    await expect(patchSyncPolicy({ paused: true })).rejects.toThrow(
      /即将推出/,
    );
  });
});
