import { describe, expect, it } from "vitest";
import type { Decision } from "../src/data/types";
import { needsYou } from "../src/visibility";

const decision = (id: string, answer?: Decision["answer"]): Decision => ({
  id,
  card_ref: null,
  question: `Question ${id}?`,
  what_happens_after: "Something happens.",
  options: [
    { id: "yes", label: "Yes" },
    { id: "no", label: "No" },
  ],
  created_at: "2026-11-10T09:00:00.000Z",
  ...(answer ? { answer } : {}),
});

const chatYes = { answer: "yes", answer_label: "Yes", answered_by: "chat" as const, answered_at: "2026-11-10T10:00:00.000Z" };

const id = "example-revised-card";
const answeredAt = "2026-11-27T19:11:26Z";
const reraisedAt = "2026-11-27T19:11:47Z";
const local = { [id]: { payload: { answered_at: answeredAt } } };

describe("needsYou", () => {
  it("shows decisions with no file answer and no app answer, in file order", () => {
    expect(needsYou([decision("a"), decision("b")], {}).map((d) => d.id)).toEqual(["a", "b"]);
  });

  it("hides a decision the file has answered", () => {
    expect(needsYou([decision("a", chatYes), decision("b")], {}).map((d) => d.id)).toEqual(["b"]);
  });

  it("hides a decision answered in this browser", () => {
    expect(needsYou([decision("a"), decision("b")], { a: { status: "pending" } }).map((d) => d.id)).toEqual(["b"]);
  });

  it("file answer wins over a different local answer", () => {
    const local = { a: { payload: { answer: "no" }, status: "delivered" } };
    const shown = needsYou([decision("a", chatYes)], local);
    expect(shown).toEqual([]);
  });

  it("shows a decision re-raised after the local answer", () => {
    const card = { ...decision(id), updated_at: reraisedAt };
    expect(needsYou([card], local)).toEqual([card]);
  });

  it("keeps a decision with a saved answer hidden when unchanged, including equal timestamps", () => {
    expect(needsYou([decision(id)], local)).toEqual([]);
    expect(needsYou([{ ...decision(id), updated_at: "2026-11-27T19:11:26.000Z" }], local)).toEqual([]);
  });

  it("compares created_at when updated_at is absent", () => {
    const card = { ...decision(id), created_at: reraisedAt };
    expect(needsYou([card], local)).toEqual([card]);
  });

  it("lets a file answer win even when the local answer is older", () => {
    const card = { ...decision(id, { ...chatYes, answered_at: reraisedAt }), updated_at: reraisedAt };
    expect(needsYou([card], local)).toEqual([]);
  });

  it("hides a decision the file answered in any shape: single, multi, custom", () => {
    const at = { answered_by: "chat" as const, answered_at: "2026-11-10T10:00:00.000Z" };
    const multi = { answer: ["yes", "no"], answer_label: ["Yes", "No"], ...at };
    const custom = { answer: "custom" as const, answer_label: "Neither", custom_text: "Neither", ...at };
    const decisions = [decision("s", chatYes), decision("m", multi), decision("c", { ...custom, answered_by: "app" }), decision("open")];
    expect(needsYou(decisions, {}).map((d) => d.id)).toEqual(["open"]);
  });

  it("ignores local answers for ids not in the file", () => {
    expect(needsYou([decision("a")], local).map((d) => d.id)).toEqual(["a"]);
  });
});
