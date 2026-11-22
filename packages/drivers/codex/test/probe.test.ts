import { describe, expect, it } from "vitest";
import { parseCodexDoctorAuth } from "../src/cli-driver.js";

describe("parseCodexDoctorAuth", () => {
  it("detects missing auth env", () => {
    const sample = "✗ auth  active model provider auth env var is missing";
    expect(parseCodexDoctorAuth(sample)).toBe(false);
  });

  it("detects ok auth", () => {
    expect(parseCodexDoctorAuth("✓ auth  logged in")).toBe(true);
  });

  it("returns null when auth line absent", () => {
    expect(parseCodexDoctorAuth("codex doctor ok")).toBe(null);
  });
});