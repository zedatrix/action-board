import { useCallback, useEffect, useLayoutEffect, useMemo, useState, type FormEvent, type ReactNode } from "react";
import { todos as bundledTodos } from "./data/todos";
import type { Todo } from "./data/types";
import type { BoardItem } from "./messages";
import { quickAdd } from "./quickadd";
import { searchId, todoEntry } from "./search";
import { useSearchEntries, useSearchTarget } from "./searchContext";
import { caughtUp, postTodo, withSaved, type Send, type TodoAction } from "./todoActions";
import { TodoItem } from "./TodoItem";
import { isDone, sortDoneTodos, sortTodos, todoRows } from "./todos";
import { useLiveTodos } from "./useLiveTodos";

const SAVE_ERROR = "Could not save. Try again.";

// The Board's to-do list (data/todos.ts, live): quick add. Every change goes
// through POST /__ab/todo, which runs ab; the live feed then brings it to every open tab.
export function TodoList({ renderMessage }: { renderMessage?: (item: BoardItem) => ReactNode }) {
  const feed = useLiveTodos(bundledTodos);
  // To-dos as the POST route returned them, shown until the feed has them too.
  const [saved, setSaved] = useState<Record<string, Todo>>({});
  const [open, setOpen] = useState<Record<string, true>>({});
  const [error, setError] = useState<string | null>(null);

  const items = useMemo(() => withSaved(feed.items, saved), [feed, saved]);
  const entries = useMemo(() => items.map(todoEntry), [items]);
  useSearchEntries(entries);
  const target = useSearchTarget();
  const picked = target?.tab === "board" ? items.find((todo) => searchId("todo", todo.id) === target.id) : undefined;
  const parent = picked?.parent_id && items.find((todo) => todo.id === picked.parent_id);
  const expand = picked && !isDone(picked) ? (parent && !isDone(parent) ? parent.id : picked.id) : undefined;
  useLayoutEffect(() => {
    if (expand) setOpen((current) => current[expand] ? current : { ...current, [expand]: true });
  }, [expand, target]);

  useEffect(() => {
    setSaved((s) => {
      const done = caughtUp(feed.items, s);
      if (done.length === 0) return s;
      const next = { ...s };
      for (const id of done) delete next[id];
      return next;
    });
  }, [feed]);

  const send: Send = useCallback(async (body: TodoAction) => {
    const { ok, todo } = await postTodo(body);
    setError(ok ? null : SAVE_ERROR);
    if (todo) setSaved((s) => ({ ...s, [todo.id]: todo }));
    return ok;
  }, []);

  const toggle = useCallback((id: string) => {
    setOpen((o) => {
      const next = { ...o };
      if (next[id]) delete next[id];
      else next[id] = true;
      return next;
    });
  }, []);

  const openTodos = sortTodos(todoRows(items, false));
  const doneTodos = sortDoneTodos(items.filter(isDone));
  const row = (t: Todo) => (
    <TodoItem key={t.id} todo={t} items={items} expanded={!!open[t.id]} onToggle={toggle} send={send} renderMessage={renderMessage} />
  );

  return (
    <section className="todos" aria-labelledby="todos-heading">
      <h2 className="kicker" id="todos-heading">
        To-do <span className="n">{openTodos.length}</span>
      </h2>
      <QuickAdd send={send} />
      {error && (
        <p className="todo-error" role="alert">
          {error}
        </p>
      )}
      {openTodos.length > 0 ? (
        <ul className="todo-list">{openTodos.map(row)}</ul>
      ) : (
        <p className="panel-empty todo-empty">No open to-dos.</p>
      )}
      {doneTodos.length > 0 && (
        <details className="todo-done">
          <summary>Done ({doneTodos.length})</summary>
          <ul className="todo-list">{doneTodos.map(row)}</ul>
        </details>
      )}
    </section>
  );
}

function QuickAdd({ send }: { send: Send }) {
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ error: boolean; text: string } | null>(null);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (busy || !text.trim()) return;
    const q = quickAdd(text);
    if ("error" in q) return setNote({ error: true, text: q.error });
    setBusy(true);
    const ok = await send({ action: "add", ...q });
    setBusy(false);
    if (!ok) return setNote(null);
    setText("");
    setNote({ error: false, text: `Added "${q.name}".` });
  };

  return (
    <form className="todo-add" onSubmit={submit}>
      <input
        className="custom-input todo-add-input"
        aria-label="Add a to-do"
        aria-describedby="todo-add-note"
        placeholder="Add a to-do: call the vendor p1"
        value={text}
        maxLength={300}
        onChange={(e) => {
          setText(e.target.value);
          setNote(null);
        }}
      />
      <button type="submit" className="btn todo-add-btn" disabled={busy || !text.trim()}>
        Add
      </button>
      <p id="todo-add-note" className={note?.error ? "todo-note todo-error" : "todo-note"} aria-live="polite">
        {note?.text}
      </p>
    </form>
  );
}
