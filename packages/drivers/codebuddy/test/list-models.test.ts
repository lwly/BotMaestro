import { describe, expect, it } from "vitest";
import { parseCodeBuddyModels } from "../src/cli-driver.js";

describe("parseCodeBuddyModels", () => {
  it("parses the --model help line", () => {
    const out = [
      "  --model <model>  Model for the current session. Please provide the",
      "    model ID. Currently supported: (fast-model, balanced-model,",
      "    deep-model, glm-5.3, glm-5.3-flash, kimi-k3.1-pro)",
    ].join("\n");
    expect(parseCodeBuddyModels(out)).toEqual([
      "fast-model",
      "balanced-model",
      "deep-model",
      "glm-5.3",
      "glm-5.3-flash",
      "kimi-k3.1-pro",
    ]);
  });

  it("strips ANSI codes before parsing", () => {
    const out =
      "\x1b[2m--model\x1b[0m Currently supported: (glm-5.3, deepseek-v4-pro)";
    expect(parseCodeBuddyModels(out)).toEqual(["glm-5.3", "deepseek-v4-pro"]);
  });

  it("returns empty when the marker is missing", () => {
    expect(parseCodeBuddyModels("no models here")).toEqual([]);
  });
});
