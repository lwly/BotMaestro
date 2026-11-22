import type { ProbeResult } from "@botmaestro/protocol";
import { describe, expect, it } from "vitest";
import {
  engineStatusLabel,
  engineUnavailableHint,
  findEngineProbe,
} from "../src/util/engines.js";
import { newEntityId } from "../src/util/ids.js";

const engines: ProbeResult[] = [
  {
    engine: "cursor",
    installed: false,
    version: null,
    loggedIn: null,
    detail: "未找到 Cursor Agent CLI",
  },
  {
    engine: "codex",
    installed: true,
    version: "0.1.0",
    loggedIn: true,
  },
];

describe("engine helpers", () => {
  it("finds probe and labels unavailable", () => {
    const cursor = findEngineProbe(engines, "cursor");
    expect(engineStatusLabel(cursor)).toBe("不可用");
    expect(engineUnavailableHint(cursor, "cursor")).toContain("Cursor Agent");
  });

  it("labels installed engines", () => {
    const codex = findEngineProbe(engines, "codex");
    expect(engineStatusLabel(codex)).toBe("已登录");
    expect(engineUnavailableHint(codex, "codex")).toBeNull();
  });
});

describe("newEntityId", () => {
  it("prefixes kind", () => {
    expect(newEntityId("bot")).toMatch(/^bot-/);
  });
});
