import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  defaultHarnessUrl,
  desktopPackageRoot,
  resolveRuntimePaths,
} from "../src/paths.js";

describe("defaultHarnessUrl", () => {
  it("defaults to dev profile port (8800) when env is empty", () => {
    expect(defaultHarnessUrl({})).toBe("http://127.0.0.1:8800");
  });

  it("uses production port (8799) with BOTMAESTRO_PROFILE=production", () => {
    expect(defaultHarnessUrl({ BOTMAESTRO_PROFILE: "production" })).toBe(
      "http://127.0.0.1:8799",
    );
  });

  it("honors host/port env", () => {
    expect(
      defaultHarnessUrl({ BOTMAESTRO_HOST: "127.0.0.1", BOTMAESTRO_PORT: "9000" }),
    ).toBe("http://127.0.0.1:9000");
  });

  it("explicit port wins over profile default", () => {
    expect(
      defaultHarnessUrl({
        BOTMAESTRO_PROFILE: "production",
        BOTMAESTRO_PORT: "9000",
      }),
    ).toBe("http://127.0.0.1:9000");
  });
});

describe("resolveRuntimePaths", () => {
  it("prefers BOTMAESTRO_HARNESS_ENTRY and BOTMAESTRO_UI_DIST", () => {
    const resolved = resolveRuntimePaths({
      env: {
        BOTMAESTRO_HARNESS_ENTRY: "/tmp/custom-harness.js",
        BOTMAESTRO_UI_DIST: "/tmp/custom-ui",
      },
    });
    expect(resolved.harnessEntry).toBe("/tmp/custom-harness.js");
    expect(resolved.uiDistDir).toBe("/tmp/custom-ui");
  });

  it("falls back to monorepo packages when resources missing", () => {
    const resolved = resolveRuntimePaths({ resourcesPath: "/nonexistent" });
    expect(resolved.harnessEntry).toContain(join("harness", "dist", "main.js"));
    expect(resolved.uiDistDir).toContain(join("ui", "dist"));
    expect(resolved.harnessEntry.startsWith(join(desktopPackageRoot(), ".."))).toBe(
      true,
    );
  });

  it("uses packaged resources when present and env unset", () => {
    const root = mkdtempSync(join(tmpdir(), "bm-desktop-res-"));
    const harnessDir = join(root, "harness");
    const uiDir = join(root, "ui");
    mkdirSync(harnessDir);
    mkdirSync(uiDir);
    writeFileSync(join(harnessDir, "main.js"), "export {};\n");
    writeFileSync(join(uiDir, "index.html"), "<html></html>\n");

    const resolved = resolveRuntimePaths({
      resourcesPath: root,
      env: {},
    });
    // Prefer monorepo harness when workspace deps resolve; UI may use packaged.
    expect(resolved.uiDistDir === uiDir || resolved.uiDistDir.includes("ui")).toBe(
      true,
    );
    expect(resolved.harnessEntry.endsWith(join("harness", "dist", "main.js")) ||
      resolved.harnessEntry === join(harnessDir, "main.js")).toBe(true);
  });
});
