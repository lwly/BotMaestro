import { describe, expect, it } from "vitest";
import {
  assertValidSessionId,
  botThreadId,
  memberSubThreadId,
  newSessionId,
  threadIdToFileStem,
  teamThreadId,
} from "./ids.js";

describe("deprecated legacy thread id helpers (migration only)", () => {
  it("builds legacy bot thread id", () => {
    expect(botThreadId("work", "eng")).toBe("work:eng");
  });

  it("builds legacy team thread id", () => {
    expect(teamThreadId("work", "squad")).toBe("team:work:squad");
  });
});

describe("session id helpers", () => {
  it("generates colon-free session ids and validates them", () => {
    for (let i = 0; i < 20; i++) {
      const id = newSessionId();
      expect(id.startsWith("sess-")).toBe(true);
      expect(() => assertValidSessionId(id)).not.toThrow();
    }
    expect(() => assertValidSessionId("bad:id")).toThrow();
    expect(() => assertValidSessionId("")).toThrow();
  });

  it("builds member sub-thread reserved key", () => {
    expect(memberSubThreadId("sess-x", "review")).toBe(
      "sess-x:member:review",
    );
  });
});

describe("thread id to file stem", () => {
  it("passes sessionId through unchanged", () => {
    expect(threadIdToFileStem("sess-abc-123")).toBe("sess-abc-123");
  });

  it("keeps :member: branch for reserved member stems", () => {
    expect(threadIdToFileStem("sess-x:member:review")).toBe(
      "sess-x_member_review",
    );
  });

  it("still folds legacy colon ids for migration rename", () => {
    expect(threadIdToFileStem("work:eng")).toBe("work_eng");
    expect(threadIdToFileStem("team:work:squad-dev")).toBe(
      "team_work_squad-dev",
    );
    expect(threadIdToFileStem("team:work:squad:member:docs")).toBe(
      "team_work_squad_member_docs",
    );
  });
});
