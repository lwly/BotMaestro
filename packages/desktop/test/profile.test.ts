import { describe, expect, it } from "vitest";
import { resolveDesktopProfile } from "../src/profile.js";

/**
 * desktop profile 判定（dev 与打包版隔离）：
 * env BOTMAESTRO_PROFILE 显式指定 > app.isPackaged 推断。
 */
describe("resolveDesktopProfile", () => {
  it("packaged (isPackaged=true) → production", () => {
    expect(resolveDesktopProfile({}, true)).toBe("production");
  });

  it("repo-run (isPackaged=false) → dev", () => {
    expect(resolveDesktopProfile({}, false)).toBe("dev");
  });

  it("explicit env overrides isPackaged", () => {
    expect(
      resolveDesktopProfile({ BOTMAESTRO_PROFILE: "dev" }, true),
    ).toBe("dev");
    expect(
      resolveDesktopProfile({ BOTMAESTRO_PROFILE: "production" }, false),
    ).toBe("production");
  });

  it("accepts prod alias and trims input", () => {
    expect(resolveDesktopProfile({ BOTMAESTRO_PROFILE: " prod " }, false)).toBe(
      "production",
    );
  });

  it("invalid env falls back to isPackaged inference", () => {
    expect(
      resolveDesktopProfile({ BOTMAESTRO_PROFILE: "staging" }, true),
    ).toBe("production");
    expect(
      resolveDesktopProfile({ BOTMAESTRO_PROFILE: "staging" }, false),
    ).toBe("dev");
  });
});
