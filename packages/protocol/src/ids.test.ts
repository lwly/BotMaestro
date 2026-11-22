import { describe, expect, it } from "vitest";
import {
  botThreadId,
  memberTurnThreadId,
  teamThreadId,
} from "./ids.js";

describe("thread id helpers", () => {
  it("builds bot thread id", () => {
    expect(botThreadId("work", "eng")).toBe("work:eng");
  });

  it("builds team thread id", () => {
    expect(teamThreadId("work", "squad")).toBe("team:work:squad");
  });

  it("builds member turn thread id", () => {
    expect(memberTurnThreadId("work", "squad", "docs")).toBe(
      "team:work:squad:member:docs",
    );
  });
});