import { describe, expect, it } from "vitest";
import { isEngineSecretId, ENGINE_SECRET_ENV } from "../src/secret-store.js";
import { SECRETS_IPC } from "../src/secrets-channels.js";

describe("secrets IPC contract", () => {
  it("exposes a minimal fixed channel set", () => {
    expect(Object.values(SECRETS_IPC).sort()).toEqual(
      [
        "botmaestro:secrets:available",
        "botmaestro:secrets:clear",
        "botmaestro:secrets:set",
        "botmaestro:secrets:status",
      ].sort(),
    );
  });

  it("allowlists engine secret ids only", () => {
    expect(isEngineSecretId("cursor")).toBe(true);
    expect(isEngineSecretId("codex")).toBe(false);
    expect(isEngineSecretId("../etc/passwd")).toBe(false);
    expect(ENGINE_SECRET_ENV.cursor).toBe("CURSOR_API_KEY");
  });
});
