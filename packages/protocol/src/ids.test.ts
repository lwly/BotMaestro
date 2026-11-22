import { describe, expect, it } from "vitest";
import {
  botThreadId,
  memberTurnThreadId,
  teamThreadId,
  threadIdToFileStem,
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

  it("maps thread id to safe file stem", () => {
    expect(threadIdToFileStem("work:eng")).toBe("work_eng");
    expect(threadIdToFileStem("team:work:squad-dev")).toBe("team_work_squad-dev");
  });
});