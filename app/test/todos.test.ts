import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { isTodos, parseTodosSource, TODOS_END, TODOS_START } from "../src/data/parse";
import { todos as realTodos } from "../src/data/todos";
import type { Todo } from "../src/data/types";
import { nextPriority, openSubtasks, sortTodos, subtaskProgress, todoRows } from "../src/todos";

let n = 0;
const t = (id: string, extra: Partial<Todo> = {}): Todo => ({
  id,
  name: id,
  priority: "medium",
  comments: [],
  created_at: `2026-11-20T09:00:${String(n++ % 60).padStart(2, "0")}.000Z`,
  updated_at: "2026-11-20T09:00:00.000Z",
  ...extra,
});
const ids = (xs: Todo[]) => xs.map((x) => x.id);

describe("todos.ts data file", () => {
  it("parses: the real file has the markers and an items list", () => {
    const src = readFileSync(new URL("../src/data/todos.ts", import.meta.url), "utf8");
    expect(src.split(TODOS_START)).toHaveLength(2);
    expect(src.split(TODOS_END)).toHaveLength(2);
    expect(parseTodosSource(src)).toEqual(realTodos);
    expect(isTodos(realTodos)).toBe(true);
  });

  it("refuses missing markers and wrong shapes", () => {
    expect(() => parseTodosSource("export const todos = {};")).toThrow(/markers missing/);
    const wrap = (v: unknown) => `${TODOS_START}\n${JSON.stringify(v)}\n${TODOS_END}`;
    expect(() => parseTodosSource(wrap({ updated_at: "x" }))).toThrow(/wrong shape/);
    expect(() => parseTodosSource(wrap({ updated_at: "x", items: [{ id: "a", name: "A" }] }))).toThrow(/wrong shape/);
    expect(parseTodosSource(wrap({ updated_at: "x", items: [t("a")] })).items[0].id).toBe("a");
  });
});

describe("sortTodos", () => {
  it("sorts by priority and creation time, regardless of stored due dates", () => {
    const createdAt = "2026-11-01T00:00:00.000Z";
    const items = [
      t("low", { priority: "low", due: { date: "2026-11-20" } }),
      t("medium-new", { due: { date: "2026-11-21" } }),
      t("medium-old", { created_at: createdAt }),
      t("urgent", { priority: "urgent" }),
      t("high-new", { priority: "high" }),
      t("high-old-b", { priority: "high", created_at: createdAt, due: { date: "2026-12-01" } }),
      t("high-old-a", { priority: "high", created_at: createdAt, due: { date: "2026-11-21" } }),
    ];
    expect(ids(sortTodos(items))).toEqual(["urgent", "high-old-b", "high-old-a", "high-new", "medium-old", "medium-new", "low"]);
    expect(ids(items)).toEqual(["low", "medium-new", "medium-old", "urgent", "high-new", "high-old-b", "high-old-a"]);
  });

  it("cycles the priority chip urgent, high, medium, low", () => {
    expect([nextPriority("urgent"), nextPriority("high"), nextPriority("medium"), nextPriority("low")]).toEqual(["high", "medium", "low", "urgent"]);
  });
});

describe("subtasks", () => {
  it("nests open subtasks and keeps open subtasks of completed or missing parents in the running list", () => {
    const doneAt = "2026-11-25T12:00:00.000Z";
    const items = [
      t("parent"),
      t("sub-open-low", { parent_id: "parent", priority: "low" }),
      t("sub-done", { parent_id: "parent", done_at: doneAt }),
      t("sub-open-high", { parent_id: "parent", priority: "high" }),
      t("done-parent", { done_at: doneAt }),
      t("open-child-of-done", { parent_id: "done-parent" }),
      t("open-child-of-missing", { parent_id: "missing" }),
    ];
    expect(ids(todoRows(items, false))).toEqual(["parent", "open-child-of-done", "open-child-of-missing"]);
    expect(ids(openSubtasks(items, "parent"))).toEqual(["sub-open-high", "sub-open-low"]);
    expect(subtaskProgress(items, "parent")).toEqual({ done: 1, total: 3 });
    expect(subtaskProgress(items, "done-parent")).toEqual({ done: 0, total: 1 });
    expect(subtaskProgress(items, "sub-done")).toBeNull();
  });
});
