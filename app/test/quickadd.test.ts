import { describe, expect, it } from "vitest";
import { quickAdd } from "../src/quickadd";

describe("quick add", () => {
  it("keeps date words, times, and spacing in the name", () => {
    expect(quickAdd("call vendor  on Friday at 3pm p1")).toEqual({ name: "call vendor  on Friday at 3pm", priority: "urgent" });
    expect(quickAdd("pay rent tomorrow")).toEqual({ name: "pay rent tomorrow" });
    expect(quickAdd("tomorrow p1")).toEqual({ name: "tomorrow", priority: "urgent" });
    expect(quickAdd("work on")).toEqual({ name: "work on" });
  });

  it("recognizes the existing priority tokens", () => {
    for (const [token, priority] of [
      ["p1", "urgent"], ["!P2", "high"], ["p3", "medium"], ["!p4", "low"],
      ["!URGENT", "urgent"], ["!high", "high"], ["!medium", "medium"], ["!low", "low"],
    ]) {
      expect(quickAdd(`${token} call vendor`)).toEqual({ name: "call vendor", priority });
    }
  });

  it("takes the first priority, removes all priority tokens, and preserves other text", () => {
    expect(quickAdd("call !high vendor p1")).toEqual({ name: "call vendor", priority: "high" });
    expect(quickAdd("review p10 and p1-related fixes")).toEqual({ name: "review p10 and p1-related fixes" });
  });

  it("rejects empty names", () => {
    for (const text of ["", "  ", "p1 !high"]) {
      expect(quickAdd(text)).toEqual({ error: "Add a name besides the priority." });
    }
  });
});
