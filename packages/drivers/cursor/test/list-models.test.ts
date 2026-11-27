import { describe, expect, it } from "vitest";
import { parseCursorModels } from "../src/cli-driver.js";

describe("parseCursorModels", () => {
  it("parses model table rows, taking the first column", () => {
    const out = [
      "Models available to your account:",
      "",
      "  Model ID                Label",
      "  composer-1              Cursor Composer",
      "  gpt-5                   GPT-5",
      "  sonnet-4-thinking       Claude Sonnet 4 (thinking)",
    ].join("\n");
    expect(parseCursorModels(out)).toEqual([
      "composer-1",
      "gpt-5",
      "sonnet-4-thinking",
    ]);
  });

  it("skips headers, usage lines and CLI options", () => {
    const out = [
      "Usage: agent models [options]",
      "  Model ID       Label",
      "  --help         Display help",
      "  gpt-5          GPT-5",
      "Error: something went wrong",
    ].join("\n");
    expect(parseCursorModels(out)).toEqual(["gpt-5"]);
  });

  it("strips ANSI codes and dedupes", () => {
    const out =
      "\x1b[36m  gpt-5\x1b[0m     GPT-5\n  gpt-5     GPT-5 again";
    expect(parseCursorModels(out)).toEqual(["gpt-5"]);
  });

  it("returns empty for authentication errors", () => {
    expect(
      parseCursorModels(
        "Error: Authentication required. Run 'agent login', pass --api-key/--auth-token.",
      ),
    ).toEqual([]);
  });
});
