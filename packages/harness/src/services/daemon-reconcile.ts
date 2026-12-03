import type { EngineId, DaemonProcInfo } from "@botmaestro/protocol";
import type { EngineDriver, DaemonProcessHost } from "@botmaestro/driver-core";
import type { Registry } from "../domain/registry.js";
import type { TranscriptStore } from "../persistence/transcript-store.js";

/** 对账决策（TECH §6.1）：owner 无会话认领 → kill 防孤儿；有认领 → 保留（续流）。 */
export function decideReconcileActions(
  procs: DaemonProcInfo[],
  hasSession: (sessionId: string) => boolean,
): { kill: string[]; keep: string[] } {
  const kill: string[] = [];
  const keep: string[] = [];
  for (const proc of procs) {
    const owner = proc.owner ?? "";
    // 兜底 owner（session:<procId>）无法对应真实会话 → 孤儿
    const sessionId = owner.startsWith("session:") ? owner.slice("session:".length) : owner;
    if (sessionId && hasSession(sessionId)) {
      keep.push(proc.id);
    } else {
      kill.push(proc.id);
    }
  }
  return { kill, keep };
}

/** owner 字段解析为 sessionId（兜底 owner session:<procId> 返回 procId，不可认领）。 */
export function ownerSessionId(owner: string): string {
  return owner.startsWith("session:") ? owner.slice("session:".length) : owner;
}

/**
 * harness 启动对账（daemon 模式）：向 daemon 要列表，
 * 无认领 owner 的进程 kill（防孤儿）；活着的保留——其输出续流由
 * DaemonProcessHost 的重连 replay 机制负责（TECH §6.1）。
 * M4-1 R6：保留的存活 turn 进程信息原样回传，供 AppContext 触发 turn reattach。
 */
export async function reconcileDaemonProcs(
  host: DaemonProcessHost,
  registry: Registry,
): Promise<{ killed: string[]; kept: string[]; keptProcs: DaemonProcInfo[] }> {
  const procs = await host.list();
  const { kill, keep } = decideReconcileActions(procs, (sessionId) => {
    try {
      registry.requireSession(sessionId);
      return true;
    } catch {
      return false;
    }
  });
  const killed: string[] = [];
  for (const procId of kill) {
    if (await host.killById(procId)) killed.push(procId);
  }
  return {
    killed,
    kept: keep,
    keptProcs: procs.filter((proc) => keep.includes(proc.id)),
  };
}

/** reattach 依赖（M4-1 R6）：从 AppContext 注入，便于单测。 */
export interface ReattachDeps {
  turns: {
    reattach(threadId: string, turnId: string, driver: EngineDriver): boolean;
  };
  transcripts: TranscriptStore;
  registry: Registry;
  getDriver(engine: EngineId): EngineDriver | undefined;
}

/**
 * M4-1 R6：daemon 对账 keep 的存活 turn 进程回挂 TurnManager。
 * 按 owner 解析会话 → Bot 引擎 driver → transcript 里最后一个未终结的
 * turn.started 作为认领 turnId。team 会话编排恢复不在本任务范围（M6-1）。
 * 返回成功回挂的 sessionId 列表。
 */
export async function reattachKeptTurns(
  deps: ReattachDeps,
  procs: DaemonProcInfo[],
): Promise<string[]> {
  const reattached: string[] = [];
  for (const proc of procs) {
    if (!proc.alive || proc.purpose !== "turn") continue;
    const sessionId = ownerSessionId(proc.owner ?? "");
    if (!sessionId) continue;
    const session = deps.registry.getSession(sessionId);
    if (!session || session.targetType !== "bot") continue;
    const bot = deps.registry.getBot(session.targetId);
    const driver = bot ? deps.getDriver(bot.engine) : undefined;
    if (!driver) continue;
    const turnId = await findOpenTurnId(deps.transcripts, sessionId);
    if (!turnId) continue;
    if (deps.turns.reattach(sessionId, turnId, driver)) {
      reattached.push(sessionId);
    }
  }
  return reattached;
}

/**
 * transcript 里最后一个未被终结事件覆盖的 turn.started（认领依据）：
 * 终结事件（turn.completed/failed）会清空 open，扫描结束时 open 即存活回合。
 */
export async function findOpenTurnId(
  transcripts: TranscriptStore,
  threadId: string,
): Promise<string | null> {
  let lines;
  try {
    lines = await transcripts.readAll(threadId);
  } catch {
    return null;
  }
  let open: string | null = null;
  for (const line of lines) {
    if (line.kind !== "runtime") continue;
    const ev = line.event;
    if (ev.type === "turn.started") {
      open = ev.turnId;
    } else if (
      (ev.type === "turn.completed" || ev.type === "turn.failed") &&
      ev.turnId === open
    ) {
      open = null;
    }
  }
  return open;
}
