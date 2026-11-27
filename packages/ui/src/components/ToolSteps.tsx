import { useState } from "react";
import type { ToolStep } from "../chat-items.js";

/** 输出超过该行数时限高并提供「查看全部」。 */
const OUTPUT_COLLAPSE_LINES = 16;

function kindLabel(toolName: string): string {
  return toolName.toLowerCase();
}

/**
 * 对话流「N 步」工具折叠块：整体开合 + 单步开合 + 全部展开/收起。
 * 流式追加不打断已展开的详情（AC-2/3/4/7/8）。
 */
export function ToolSteps({
  steps,
  streaming,
}: {
  steps: ToolStep[];
  streaming?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [expandedIds, setExpandedIds] = useState<Set<string>>(() => new Set());

  const toggleStep = (id: string) => {
    setExpandedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) {
        next.delete(id);
      } else {
        next.add(id);
      }
      return next;
    });
  };

  const setAllSteps = (expand: boolean) => {
    setExpandedIds(expand ? new Set(steps.map((s) => s.id)) : new Set());
  };

  const failedCount = steps.filter((s) => s.failed).length;

  return (
    <div className="tool-steps">
      <button
        type="button"
        className="tool-steps-head"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        title={open ? "收起执行步骤" : "展开执行步骤"}
      >
        <span className={`tool-steps-arrow${open ? " open" : ""}`}>▸</span>
        <span className="tool-steps-title">
          {steps.length} 步
          {failedCount > 0 ? ` · ${failedCount} 失败` : ""}
        </span>
        {streaming && <span className="tool-steps-live">执行中…</span>}
      </button>
      {open && (
        <div className="tool-steps-body">
          {steps.length > 2 && (
            <div className="tool-steps-toolbar">
              <button type="button" onClick={() => setAllSteps(true)}>
                全部展开
              </button>
              <button type="button" onClick={() => setAllSteps(false)}>
                全部收起
              </button>
            </div>
          )}
          {steps.map((step) => {
            const detailOpen = expandedIds.has(step.id);
            const outputLines = step.output ? step.output.split("\n").length : 0;
            const outputLong = outputLines > OUTPUT_COLLAPSE_LINES;
            return (
              <div
                key={step.id}
                className={`tool-step${step.failed ? " failed" : ""}`}
              >
                <button
                  type="button"
                  className="tool-step-row"
                  onClick={() => toggleStep(step.id)}
                  aria-expanded={detailOpen}
                >
                  <span className={`tool-step-kind ${kindLabel(step.toolName)}`}>
                    &gt; {kindLabel(step.toolName)}
                  </span>
                  <span className="tool-step-summary">
                    {step.failed ? "✕ " : ""}
                    {step.summary}
                  </span>
                </button>
                {detailOpen && (
                  <div className="tool-step-detail">
                    <div className="tool-step-label">入参</div>
                    <pre>{step.input ?? step.summary}</pre>
                    {step.output && (
                      <>
                        <div className="tool-step-label">
                          输出
                          {typeof step.exitCode === "number"
                            ? ` · exit ${step.exitCode}`
                            : ""}
                        </div>
                        <pre className={outputLong ? "clamped" : ""}>
                          {step.output}
                        </pre>
                        {outputLong && (
                          <button
                            type="button"
                            className="tool-step-view-all"
                            onClick={(e) => {
                              e.currentTarget
                                .closest(".tool-step-detail")
                                ?.querySelector("pre.clamped")
                                ?.classList.remove("clamped");
                              e.currentTarget.remove();
                            }}
                          >
                            查看全部
                          </button>
                        )}
                      </>
                    )}
                    {!step.output && step.failed && (
                      <div className="tool-step-label tool-step-error">
                        该步骤失败，但本次未捕获输出
                      </div>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
