import { describe, expect, it } from "vitest";
import {
  HEALTH_RECONNECT_MS,
  isHarnessReachable,
} from "../src/util/health-poll.js";

describe("health-poll", () => {
  it("exposes a short reconnect interval for UI retries", () => {
    expect(HEALTH_RECONNECT_MS).toBeGreaterThanOrEqual(1000);
    expect(HEALTH_RECONNECT_MS).toBeLessThanOrEqual(10_000);
  });

  it("treats health.ok as the sole reachability signal", () => {
    expect(isHarnessReachable({ ok: true })).toBe(true);
    expect(isHarnessReachable({ ok: false })).toBe(false);
  });
});
