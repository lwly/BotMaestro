import type { ApprovalRequiredEvent } from "@botmaestro/protocol";

export function approvalPathCandidate(ev: ApprovalRequiredEvent): string | null {
  const payload = ev.payload;
  if (ev.kind === "path" && typeof payload.path === "string") {
    return payload.path;
  }
  if (ev.kind === "command" && typeof payload.cwd === "string") {
    return payload.cwd;
  }
  if (typeof payload.cwd === "string") return payload.cwd;
  return null;
}