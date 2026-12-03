import type { DaemonProcInfo } from "@botmaestro/protocol";
import type { Registry } from "../domain/registry.js";
import type { DaemonProcessHost } from "@botmaestro/driver-core";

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

/**
 * harness 启动对账（daemon 模式）：向 daemon 要列表，
 * 无认领 owner 的进程 kill（防孤儿）；活着的保留——其输出续流由
 * DaemonProcessHost 的重连 replay 机制负责（TECH §6.1）。
 */
export async function reconcileDaemonProcs(
  host: DaemonProcessHost,
  registry: Registry,
): Promise<{ killed: string[]; kept: string[] }> {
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
  return { killed, kept: keep };
}
