import type { Todo, TodoPriority } from "./data/types";

export const TODO_PRIORITIES: TodoPriority[] = ["urgent", "high", "medium", "low"];
const isTodoPriority = (v: unknown): v is TodoPriority => TODO_PRIORITIES.includes(v as TodoPriority);
// Tapping the priority chip: urgent -> high -> medium -> low -> urgent.
export const nextPriority = (p: TodoPriority): TodoPriority => TODO_PRIORITIES[(TODO_PRIORITIES.indexOf(p) + 1) % 4];

export const isDone = (t: Todo): boolean => !!t.done_at;
// Anything but the four levels (a hand edit) counts as medium.
const rank = (t: Todo) => (isTodoPriority(t.priority) ? TODO_PRIORITIES.indexOf(t.priority) : 2);
export const compareTodoPriority = (a: Todo, b: Todo): number => rank(a) - rank(b);
const compareCreatedAt = (a: Todo, b: Todo) => a.created_at < b.created_at ? -1 : a.created_at > b.created_at ? 1 : 0;

// Priority first, then oldest created first. Equal keys keep their input order.
export function sortTodos(items: Todo[]): Todo[] {
  return [...items].sort((a, b) => compareTodoPriority(a, b) || compareCreatedAt(a, b));
}

// A subtask appears as a row if its parent is missing or in a different completion state.
export function todoRows(items: Todo[], done: boolean): Todo[] {
  const byId = new Map(items.map((t) => [t.id, t]));
  return items.filter((t) => {
    if (isDone(t) !== done) return false;
    const parent = t.parent_id ? byId.get(t.parent_id) : undefined;
    return !parent || isDone(parent) !== done;
  });
}

// Newest completion first; an unparseable done_at goes last.
const doneAt = (t: Todo) => Date.parse(t.done_at ?? "") || 0;
export const sortDoneTodos = (items: Todo[]): Todo[] => [...items].sort((a, b) => doneAt(b) - doneAt(a));

export function openSubtasks(items: Todo[], id: string): Todo[] {
  return sortTodos(items.filter((t) => t.parent_id === id && !isDone(t)));
}

// "2/3": done and total subtasks, or null when there are none.
export function subtaskProgress(items: Todo[], id: string): { done: number; total: number } | null {
  const subs = items.filter((t) => t.parent_id === id);
  return subs.length ? { done: subs.filter(isDone).length, total: subs.length } : null;
}
