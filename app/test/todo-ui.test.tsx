// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Todo, Todos } from "../src/data/types";
import type { BoardItem } from "../src/messages";
import { TODO_PATH, TODOS_PATH } from "../src/useLiveTodos";

const LATER = "2026-11-26T17:00:05.000Z";

const t = (id: string, name: string, extra: Partial<Todo> = {}): Todo => ({
  id,
  name,
  priority: "medium",
  comments: [],
  created_at: "2026-11-20T12:00:00.000Z",
  updated_at: "2026-11-20T12:00:00.000Z",
  ...extra,
});

const fixture: Todos = {
  updated_at: "2026-11-26T16:00:00.000Z",
  items: [
    t("a", "Pay rent", { due: { date: "2026-11-25" } }),
    t("b", "Call Vendor", {
      priority: "urgent",
      due: { date: "2026-11-26", time: "15:00" },
      comments: [{ id: "c1", text: "left a voicemail", author: "bot", at: "2026-11-26T14:00:00.000Z" }],
    }),
    t("c", "Send invoice", { priority: "high", due: { date: "2026-11-26", time: "09:00" } }),
    t("d", "Plan offsite", { priority: "low", due: { date: "2026-11-28" } }),
    t("e", "Read book", { description: "List at https://books.example/list." }),
    t("f", "Book flights", { priority: "high", due: { date: "2026-11-27" }, created_at: "2026-11-19T12:00:00.000Z" }),
    t("g", "Old thing", { due: { date: "2026-11-20" }, done_at: "2026-11-26T15:00:00.000Z" }),
    t("h", "Older thing", { done_at: "2026-11-24T15:00:00.000Z" }),
    t("s1", "Find number", { parent_id: "b", done_at: "2026-11-26T16:00:00.000Z" }),
    t("s2", "Prep notes", { parent_id: "b" }),
  ],
};

vi.mock("../src/data/todos", () => ({ todos: fixture }));
vi.mock("../src/data/board", () => ({
  board: { updated_at: "2026-11-26T16:00:00Z", decisions: [], glance: { waiting: [], tickets: [] } },
}));

// A stand-in for the browser's EventSource that the test drives by hand.
class FakeEventSource extends EventTarget {
  static instances: FakeEventSource[] = [];
  readyState = 0;
  constructor(public url: string) {
    super();
    FakeEventSource.instances.push(this);
  }
  close() {
    this.readyState = 2;
  }
}

let posted: Record<string, unknown>[];
let status: number;

// The POST route as ab answers it: the to-do after the change.
function reply(body: Record<string, unknown>): Todo {
  const { action, id, ...rest } = body as { action: string; id?: string } & Record<string, unknown>;
  const old = fixture.items.find((x) => x.id === id);
  if (action === "add") return { ...t("new-1", rest.name as string), ...(rest as Partial<Todo>), created_at: LATER, updated_at: LATER };
  if (action === "done") return { ...old!, done_at: LATER, updated_at: LATER };
  if (action === "reopen") {
    const { done_at: _, ...open } = old!;
    return { ...open, updated_at: LATER };
  }
  if (action === "comment") return { ...old!, comments: [...old!.comments, { id: "c2", text: rest.text as string, author: "Ethan", at: LATER }], updated_at: LATER };
  return { ...old!, ...(rest as Partial<Todo>), updated_at: LATER };
}

beforeEach(() => {
  posted = [];
  status = 200;
  FakeEventSource.instances = [];
  vi.stubGlobal("EventSource", FakeEventSource);
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      if (url !== TODO_PATH) throw new Error("no network in tests");
      const body = JSON.parse(String(init!.body));
      posted.push(body);
      if (status !== 200) return new Response(JSON.stringify({ ok: false }), { status });
      return new Response(JSON.stringify({ ok: true, todo: reply(body) }), { status: 200 });
    }),
  );
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

async function renderList(renderMessage?: (item: BoardItem) => ReactNode) {
  const { TodoList } = await import("../src/TodoList");
  render(<TodoList renderMessage={renderMessage} />);
}

const names = () => [...document.querySelectorAll(".todos > .todo-list > .todo .todo-title")].map((e) => e.textContent);
const row = (name: string) => [...document.querySelectorAll<HTMLElement>(".todo")].find((r) => r.querySelector(".todo-title")?.textContent === name)!;
const done = () => document.querySelector<HTMLDetailsElement>(".todo-done")!;
const flush = () => act(async () => {});

describe("Board to-do list", () => {
  it("shows one running list sorted by priority and creation time", async () => {
    await renderList();
    expect(names()).toEqual(["Call Vendor", "Book flights", "Send invoice", "Pay rent", "Read book", "Plan offsite"]);
    expect(row("Call Vendor").dataset.priority).toBe("urgent");
    expect(row("Call Vendor").querySelector(".todo-urgent")).not.toBeNull();
    expect(row("Send invoice").querySelector(".todo-urgent")).toBeNull();
    expect(done().open).toBe(false);
    expect(screen.getByText("Done (3)")).toBeTruthy();
  });

  it("renders no date controls or labels in rows, details, or Done", async () => {
    await renderList();
    fireEvent.click(within(row("Call Vendor")).getByRole("button", { name: "Call Vendor" }));
    fireEvent.click(screen.getByText("Done (3)"));
    const panel = screen.getByRole("region", { name: /To-do/ });
    expect(panel.querySelector("time, input[type=date], input[type=time], .todo-due, .todo-day")).toBeNull();
    expect(panel.textContent).not.toMatch(/Today|Upcoming|Tomorrow|No date|Due date|overdue|Nov 26/i);
    expect(screen.getByPlaceholderText("Add a to-do: call the vendor p1")).toBeTruthy();
  });

  it("shows priority, subtask progress and comment count chips on each row", async () => {
    await renderList();
    const r = within(row("Call Vendor"));
    expect(r.getByRole("button", { name: "Priority urgent, tap for high" }).textContent).toBe("urgent");
    expect(r.getByLabelText("1 of 2 subtasks done").textContent).toBe("1/2");
    expect(r.getByLabelText("1 comment").textContent).toBe("1");
    expect(row("Pay rent").querySelector(".todo-subs, .todo-comments")).toBeNull();
  });

  it("quick add keeps date words in the name and puts the new item in the running list", async () => {
    await renderList();
    const input = screen.getByRole("textbox", { name: "Add a to-do" });
    fireEvent.change(input, { target: { value: "call vendor Friday 3pm p1" } });
    await act(async () => fireEvent.submit(input.closest("form")!));
    expect(posted).toEqual([{ action: "add", name: "call vendor Friday 3pm", priority: "urgent" }]);
    expect((input as HTMLInputElement).value).toBe("");
    expect(document.getElementById("todo-add-note")!.textContent).toBe('Added "call vendor Friday 3pm".');
    expect(names().slice(0, 2)).toEqual(["Call Vendor", "call vendor Friday 3pm"]);
  });

  it("quick add refuses text containing only priority tokens", async () => {
    await renderList();
    const input = screen.getByRole("textbox", { name: "Add a to-do" });
    fireEvent.change(input, { target: { value: "p1" } });
    await act(async () => fireEvent.submit(input.closest("form")!));
    expect(posted).toEqual([]);
    expect((input as HTMLInputElement).value).toBe("p1");
    expect(document.getElementById("todo-add-note")!.textContent).toBe("Add a name besides the priority.");
  });

  it("moves a completed to-do out of the running list into the collapsed Done section", async () => {
    await renderList();
    await act(async () => fireEvent.click(within(row("Send invoice")).getByRole("checkbox", { name: "Complete Send invoice" })));
    expect(posted).toEqual([{ action: "done", id: "c" }]);
    expect(names()).not.toContain("Send invoice");
    expect(done().open).toBe(false);
    fireEvent.click(screen.getByText("Done (4)"));
    expect(done().open).toBe(true);
    expect(within(done()).getByRole("button", { name: "Reopen Send invoice" })).toBeTruthy();
  });

  it("reopens to-dos in the running list and subtasks under their open parent", async () => {
    await renderList();
    fireEvent.click(screen.getByText("Done (3)"));
    await act(async () => fireEvent.click(within(done()).getByRole("button", { name: "Reopen Find number" })));
    expect(posted).toEqual([{ action: "reopen", id: "s1" }]);
    expect(screen.getByText("Done (2)")).toBeTruthy();
    expect(within(done()).queryByText("Find number")).toBeNull();
    const parent = within(row("Call Vendor"));
    fireEvent.click(parent.getByRole("button", { name: "Call Vendor" }));
    expect(parent.getByRole("checkbox", { name: "Find number" })).toBeTruthy();

    await act(async () => fireEvent.click(within(done()).getByRole("button", { name: "Reopen Old thing" })));
    expect(posted[1]).toEqual({ action: "reopen", id: "g" });
    expect(screen.getByText("Done (1)")).toBeTruthy();
    expect(names()).toContain("Old thing");
  });

  it("cycles priority from the chip", async () => {
    await renderList();
    await act(async () => fireEvent.click(within(row("Pay rent")).getByRole("button", { name: "Priority medium, tap for low" })));
    expect(posted).toEqual([{ action: "update", id: "a", priority: "low" }]);
    expect(row("Pay rent").dataset.priority).toBe("low");
  });

  it("expands a row to its details and comments thread, and adds a comment", async () => {
    await renderList();
    const name = within(row("Call Vendor")).getByRole("button", { name: /Call Vendor/ });
    fireEvent.click(name);
    expect(name.getAttribute("aria-expanded")).toBe("true");
    const r = within(row("Call Vendor"));
    expect((r.getByRole("textbox", { name: "Name" }) as HTMLInputElement).value).toBe("Call Vendor");
    expect(r.getByRole("group", { name: "Priority" })).toBeTruthy();
    expect(r.getByRole("button", { name: "urgent", pressed: true })).toBeTruthy();
    expect([...row("Call Vendor").querySelectorAll(".todo-subtask span")].map((e) => e.textContent)).toEqual(["Prep notes"]);
    expect(row("Call Vendor").querySelector(".todo-comment")!.textContent).toContain("left a voicemail");
    expect(row("Call Vendor").querySelector(".todo-comment-meta")!.textContent).toBe("bot");

    fireEvent.change(r.getByRole("textbox", { name: "Add a comment" }), { target: { value: "  call back at 4  " } });
    await act(async () => fireEvent.click(r.getByRole("button", { name: "Comment" })));
    expect(posted).toEqual([{ action: "comment", id: "b", text: "call back at 4" }]);
    const thread = [...row("Call Vendor").querySelectorAll(".todo-comment p")].map((e) => e.textContent);
    expect(thread).toEqual(["left a voicemail", "call back at 4"]);
    expect(within(row("Call Vendor")).getByLabelText("2 comments")).toBeTruthy();
    expect((r.getByRole("textbox", { name: "Add a comment" }) as HTMLInputElement).value).toBe("");

    fireEvent.click(name);
    expect(row("Call Vendor").querySelector(".todo-details")).toBeNull();
  });

  it("adds a subtask under the expanded to-do and saves an edited name on blur", async () => {
    await renderList();
    fireEvent.click(within(row("Call Vendor")).getByRole("button", { name: /Call Vendor/ }));
    const r = within(row("Call Vendor"));
    fireEvent.change(r.getByRole("textbox", { name: "Add a subtask" }), { target: { value: "Dial in" } });
    await act(async () => fireEvent.submit(r.getByRole("textbox", { name: "Add a subtask" }).closest("form")!));
    const nameField = r.getByRole("textbox", { name: "Name" });
    fireEvent.change(nameField, { target: { value: "Call Vendor back " } });
    await act(async () => fireEvent.blur(nameField));
    expect(posted).toEqual([
      { action: "add", name: "Dial in", parent_id: "b" },
      { action: "update", id: "b", name: "Call Vendor back" },
    ]);
  });

  it("shows an error when the server refuses a change", async () => {
    status = 502;
    await renderList();
    await act(async () => fireEvent.click(within(row("Pay rent")).getByRole("checkbox")));
    expect(screen.getByRole("alert").textContent).toBe("Could not save. Try again.");
    expect(names()).toContain("Pay rent");
  });

  it("follows live todos events on the shared stream", async () => {
    await renderList();
    const es = FakeEventSource.instances.at(-1)!;
    const next: Todos = { updated_at: LATER, items: [t("z", "Brand new", { due: { date: "2026-11-26" } })] };
    act(() => void es.dispatchEvent(new MessageEvent("todos", { data: JSON.stringify(next) })));
    expect(names()).toEqual(["Brand new"]);
    expect(done()).toBeNull();
    act(() => void es.dispatchEvent(new MessageEvent("todos", { data: '{"items":"nope"}' })));
    expect(names()).toEqual(["Brand new"]);
    await flush();
    expect(vi.mocked(fetch).mock.calls.filter(([url]) => url === TODOS_PATH)).toHaveLength(0);
  });

  it("puts one Message Six on every open and every done to-do row", async () => {
    const renderMessage = vi.fn((item: BoardItem) => (
      <button type="button" aria-label={`Message Six about ${item.item_title}`} data-item={`${item.item_section}:${item.item_id}`}>Message Six</button>
    ));
    await renderList(renderMessage);
    fireEvent.click(screen.getByText("Done (3)"));
    fireEvent.click(within(row("Call Vendor")).getByRole("button", { name: "Call Vendor" }));
    const subtasks = [...row("Call Vendor").querySelectorAll<HTMLElement>(".todo-subtask")];
    expect(subtasks.map((s) => s.dataset.todoId)).toEqual(["s2"]);
    for (const s of subtasks) {
      expect([...s.querySelectorAll<HTMLElement>("[data-item]")].map((b) => b.dataset.item)).toEqual([`todo:${s.dataset.todoId}`]);
    }
    const rows = [...document.querySelectorAll<HTMLElement>(".todos .todo-list > .todo")];
    expect(rows.map((r) => r.dataset.todoId).sort()).toEqual(["a", "b", "c", "d", "e", "f", "g", "h", "s1"]);
    for (const r of rows) {
      const name = r.querySelector(".todo-title")!.textContent;
      expect(within(r).getAllByRole("button", { name: `Message Six about ${name}` })).toHaveLength(1);
    }
    const item = (id: string) => renderMessage.mock.calls.map(([i]) => i).find((i) => i.item_id === id);
    expect(item("b")).toEqual({
      item_section: "todo", item_id: "b", item_title: "Call Vendor", item_status: "urgent",
      item_context: "Board to-do list. bot: left a voicemail",
    });
    expect(item("e")).toEqual({
      item_section: "todo", item_id: "e", item_title: "Read book", item_status: "medium",
      item_link: "https://books.example/list", item_context: "Board to-do list. List at https://books.example/list.",
    });
  });

  it("sends an item.message for a to-do through the real App pipeline", async () => {
    vi.stubEnv("ACTION_BOARD_WEBHOOK_URL", "http://hook.test/six");
    const fetcher = vi.fn<typeof fetch>(async (url, init) => {
      if (url === TODO_PATH) return Response.json({ ok: true, todo: reply(JSON.parse(String(init!.body))) });
      if (url === "/__ab/webhook") return Response.json({ status: 204 });
      if (url === "/__ab/delivery-log") return new Response(null, { status: 204 });
      throw new TypeError("Direct fetch blocked");
    });
    vi.stubGlobal("fetch", fetcher);
    const { default: Tabs } = await import("../src/Tabs");
    render(<Tabs />);

    const button = within(row("Pay rent")).getByRole("button", { name: "Message Six about Pay rent" });
    fireEvent.click(button);
    const field = screen.getByRole("textbox", { name: "Message to Six about Pay rent" });
    fireEvent.change(field, { target: { value: "Paid yet?" } });
    fireEvent.keyDown(field, { key: "Enter", code: "Enter" });
    expect(await within(row("Pay rent")).findByText(/^Sent to Six/)).toBeTruthy();
    const sent = fetcher.mock.calls.filter(([url]) => url === "/__ab/webhook").map(([, init]) => JSON.parse(String(init?.body)));
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({
      event: "item.message", item_section: "todo", item_id: "a", item_title: "Pay rent",
      item_status: "medium", item_context: "Board to-do list.", text: "Paid yet?",
    });
    expect(sent[0]).not.toHaveProperty("item_link");
  });
});
