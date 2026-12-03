import { describe, expect, it } from "vitest";
import { decideReconcileActions } from "../src/services/daemon-reconcile.js";
import type { DaemonProcInfo } from "@botmaestro/protocol";

const proc = (id: string, owner: string, alive = true): DaemonProcInfo => ({
  id,
  pid: 123,
  purpose: "turn",
  owner,
  alive,
});

describe("daemon 对账决策（TECH §6.1）", () => {
  const hasSession = (id: string) => id === "sess-alive" || id === "sess-deleted-but-kept";

  it("有会话认领的保留，无认领的 kill（含兜底 owner 格式）", () => {
    const actions = decideReconcileActions(
      [
        proc("turn:1", "sess-alive"),
        proc("probe:2", "session:probe:2"), // 兜底 owner → 孤儿
        proc("turn:3", "sess-gone"),
        proc("turn:4", "sess-deleted-but-kept", false),
      ],
      hasSession,
    );
    expect(actions.keep).toEqual(["turn:1", "turn:4"]);
    expect(actions.kill.sort()).toEqual(["probe:2", "turn:3"]);
  });

  it("空 owner 视为孤儿", () => {
    const actions = decideReconcileActions([proc("turn:9", "")], hasSession);
    expect(actions.kill).toEqual(["turn:9"]);
  });

  it("alive:false 的进程同样参与对账（清理残留记录）", () => {
    const actions = decideReconcileActions([proc("turn:5", "sess-alive", false)], hasSession);
    expect(actions.keep).toEqual(["turn:5"]);
  });
});
