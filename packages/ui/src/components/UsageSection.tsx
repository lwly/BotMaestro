import { useEffect, useState } from "react";
import type { ProbeResult, UsageSnapshotDto } from "@botmaestro/protocol";
import { fetchUsageSnapshot, refreshUsage } from "../api.js";
import { unsupportedUsageLabel, usageToCardView, type UsageCardView } from "../util/usage-view.js";

type Props = { engines: ProbeResult[] };

const REFRESH_MS = 60_000;

/** 用量卡片的百分比条颜色档位（涨跌无关，按用量）。 */
function barClass(percent: number): string {
  if (percent >= 100) return "usage-bar exhausted";
  if (percent >= 80) return "usage-bar tight";
  return "usage-bar ok";
}

function Card({ card }: { card: UsageCardView }) {
  return (
    <div className="pairing-box">
      <div style={{ display: "flex", gap: 12, alignItems: "center" }}>
        <strong>{card.title}</strong>
        <span className={`status ${card.state === "ok" && !card.stale ? "ok" : card.state === "exhausted" ? "bad" : ""}`}>
          {card.stateLabel}
        </span>
        {card.stale && card.staleLabel && <span className="form-hint">{card.staleLabel}</span>}
      </div>
      {card.windows.map((w) => (
        <div key={`${w.kindLabel}-${w.window.windowStartsAt}`} style={{ marginTop: 8 }}>
          <div style={{ display: "flex", justifyContent: "space-between", gap: 8 }}>
            <span>
              {w.kindLabel}
              {w.resetsInMin !== null ? ` · ${w.resetsInMin} 分钟后重置` : ""}
            </span>
            <span>{w.usedPercent}%</span>
          </div>
          <div className={barClass(w.usedPercent)}>
            <div className="usage-bar-fill" style={{ width: `${Math.min(100, w.usedPercent)}%` }} />
          </div>
          {w.paceNote && <p className="form-hint">{w.paceNote}</p>}
        </div>
      ))}
      {card.advice.map((a) => (
        <p key={a.kind} className="form-hint">
          💡 {a.label}
        </p>
      ))}
    </div>
  );
}

/**
 * 用量页（M2-5）：读 GET /engines/usage 聚合快照；建议/节奏说明由 protocol
 * 纯函数（windowPace/agentAdvice）在 UI 侧生成；过时读数标灰不参与建议。
 */
export function UsageSection({ engines }: Props) {
  const [snapshot, setSnapshot] = useState<UsageSnapshotDto | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [now, setNow] = useState(() => Date.now());

  const load = (force: boolean): void => {
    if (busy) return;
    if (force) setBusy(true);
    void (force ? refreshUsage() : fetchUsageSnapshot())
      .then(setSnapshot)
      .catch((err: unknown) => setError(err instanceof Error ? err.message : "加载用量失败"))
      .finally(() => setBusy(false));
  };

  useEffect(() => {
    load(false);
    const timer = setInterval(() => {
      setNow(Date.now());
      load(false);
    }, REFRESH_MS);
    return () => clearInterval(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // 支持探测的引擎才有卡片；不支持的显示「暂不支持」而非空卡片
  const supported = engines.filter((e) => e.capabilities?.usageProbe === true).map((e) => e.engine);
  const unsupported = engines.filter((e) => e.capabilities?.usageProbe === false).map((e) => e.engine);
  const usages = snapshot?.usages ?? [];
  const cards = supported
    .flatMap((engine) => {
      const perEngine = usages.filter((u) => u.engine === engine);
      return perEngine.length > 0 ? perEngine.map((u) => usageToCardView(u, now)) : [];
    });
  const fetchedAt = snapshot?.fetchedAt ?? 0;

  return (
    <section className="settings-section">
      <div className="settings-section-head">
        <h3>用量</h3>
        <span className="form-hint">
          {fetchedAt > 0 ? `更新于 ${new Date(fetchedAt).toLocaleTimeString()}` : "尚未获取"}
        </span>
        <button type="button" disabled={busy} onClick={() => load(true)}>
          {busy ? "刷新中…" : "立即刷新"}
        </button>
      </div>
      <p className="form-hint">
        官方只给百分比与重置时间；建议由本地算法按窗口节奏推算，仅供参考。
      </p>
      {error && <p className="form-error">{error}</p>}
      <div className="form-grid">
        {cards.map((card, i) => (
          <Card key={`${card.title}-${i}`} card={card} />
        ))}
        {snapshot && cards.length === 0 && (
          <p className="form-hint">已支持的引擎暂无可用读数（未登录或读取失败显示「未知」）。</p>
        )}
        {unsupported.map((engine) => (
          <p key={engine} className="form-hint">
            {unsupportedUsageLabel(engine)}
          </p>
        ))}
      </div>
    </section>
  );
}
