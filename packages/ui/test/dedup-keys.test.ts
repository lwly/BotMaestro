import { describe, expect, it } from "vitest";
import { SeenKeys, acceptEventOnce } from "../src/util/dedup-keys.js";

describe("SeenKeys", () => {
  it("returns true on first sight and false on repeats", () => {
    const seen = new SeenKeys();
    expect(seen.see("s1:t1:approval.required:7")).toBe(true);
    expect(seen.see("s1:t1:approval.required:7")).toBe(false);
    expect(seen.see("s1:t1:approval.required:7")).toBe(false);
    expect(seen.see("s1:t1:approval.required:8")).toBe(true);
    expect(seen.size).toBe(2);
  });

  it("evicts least-recently-used keys beyond capacity", () => {
    const seen = new SeenKeys(3);
    seen.see("k1");
    seen.see("k2");
    seen.see("k3");
    // 命中 k1 刷新其 LRU 位次 → k2 成为最旧
    expect(seen.see("k1")).toBe(false);
    seen.see("k4");
    expect(seen.size).toBe(3);
    expect(seen.has("k2")).toBe(false);
    expect(seen.has("k1")).toBe(true);
    expect(seen.has("k3")).toBe(true);
    expect(seen.has("k4")).toBe(true);
  });

  it("rejects invalid capacity", () => {
    expect(() => new SeenKeys(0)).toThrow();
    expect(() => new SeenKeys(-1)).toThrow();
  });

  it("clears all keys", () => {
    const seen = new SeenKeys();
    seen.see("a");
    seen.clear();
    expect(seen.size).toBe(0);
    expect(seen.see("a")).toBe(true);
  });
});

describe("acceptEventOnce", () => {
  it("counts the same event only once via dedupKey", () => {
    const seen = new SeenKeys();
    const ev = { dedupKey: "s1:t1:approval.required:7" };
    // 实时推送 + 断连重放补发同键事件：只接受一次
    expect(acceptEventOnce(seen, ev)).toBe(true);
    expect(acceptEventOnce(seen, { ...ev })).toBe(false);
    expect(acceptEventOnce(seen, { dedupKey: "s1:t1:approval.required:7" })).toBe(
      false,
    );
    // 另一事件不受影响
    expect(acceptEventOnce(seen, { dedupKey: "s1:t1:turn.completed:9" })).toBe(
      true,
    );
  });

  it("passes through events without dedupKey", () => {
    const seen = new SeenKeys();
    expect(acceptEventOnce(seen, {})).toBe(true);
    expect(acceptEventOnce(seen, {})).toBe(true);
    expect(seen.size).toBe(0);
  });
});
