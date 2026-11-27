import { useCallback, useRef, useState } from "react";
import type { ChatItem } from "../chat-items.js";

function pad(n: number): string {
  return n < 10 ? `0${n}` : String(n);
}

/**
 * 气泡底部时间文案：当天只显示 HH:mm；同年补月日；跨年补全日期。
 * 无效/缺省时间戳返回空串（隐藏时间，仅保留复制按钮）。
 */
export function formatMsgTime(ts: string | undefined): string {
  if (!ts) return "";
  const d = new Date(ts);
  if (Number.isNaN(d.getTime())) return "";
  const now = new Date();
  const hm = `${pad(d.getHours())}:${pad(d.getMinutes())}`;
  if (d.toDateString() === now.toDateString()) return hm;
  const md = `${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${hm}`;
  if (d.getFullYear() === now.getFullYear()) return md;
  return `${d.getFullYear()}-${md}`;
}

function fullTime(ts: string): string {
  const d = new Date(ts);
  if (Number.isNaN(d.getTime())) return ts;
  return d.toLocaleString("zh-CN", { hour12: false });
}

async function copyText(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    /* fall through to legacy path */
  }
  try {
    const ta = document.createElement("textarea");
    ta.value = text;
    ta.style.position = "fixed";
    ta.style.opacity = "0";
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand("copy");
    ta.remove();
    return ok;
  } catch {
    return false;
  }
}

/** 消息气泡底部 meta 行：时间 + 快捷复制。 */
export function MessageMeta({ item }: { item: ChatItem }) {
  const [copied, setCopied] = useState(false);
  const timer = useRef<number | undefined>(undefined);

  const onCopy = useCallback(async () => {
    const ok = await copyText(item.text);
    if (!ok) return;
    setCopied(true);
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setCopied(false), 1500);
  }, [item.text]);

  if (!item.text) return null;
  const time = formatMsgTime(item.ts);

  return (
    <div className="msg-meta">
      {time && (
        <span className="msg-time" title={fullTime(item.ts!)}>
          {time}
        </span>
      )}
      <button
        type="button"
        className={`msg-copy${copied ? " copied" : ""}`}
        title="复制全文"
        onClick={() => void onCopy()}
      >
        {copied ? "已复制" : "复制"}
      </button>
    </div>
  );
}
