// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Board } from "../src/data/types";
import { STORAGE_KEY } from "../src/delivery";

const HOOK = "http://hook.test/six";

const decision = (id: string, extra: object = {}) => ({
  id,
  card_ref: "ROWS-1",
  question: "Same question?",
  what_happens_after: "Something happens.",
  options: [
    { id: "yes", label: "Yes" },
    { id: "no", label: "No" },
  ],
  created_at: "2026-11-10T09:00:00.000Z",
  ...extra,
});

vi.mock("../src/data/board", () => ({
  board: {
    updated_at: "2026-11-10T09:00:00.000Z",
    decisions: [decision("s1"), decision("s2", { allowCustom: false }), decision("m1", { multiSelect: true }), decision("m2", { multiSelect: true })],
    glance: {
      waiting: [
        { title: "Item A", who: "QA" },
        { title: "Item B", who: "QA" },
      ],
      tickets: [],
    },
  } satisfies Board,
}));

let posted: Record<string, unknown>[];

beforeEach(() => {
  vi.resetModules();
  window.localStorage.clear();
  posted = [];
  vi.stubEnv("ACTION_BOARD_WEBHOOK_URL", HOOK);
  vi.stubEnv("ACTION_BOARD_WEBHOOK_AUTH", "Bearer test");
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init: RequestInit) => {
      if (url === HOOK) {
        posted.push(JSON.parse(String(init.body)));
        return new Response("ok", { status: 200 });
      }
      if (url === "/__ab/delivery-log") return new Response(null, { status: 204 });
      throw new Error("no network in tests");
    }),
  );
});
afterEach(() => {
  cleanup();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

async function renderApp() {
  const { default: App } = await import("../src/App");
  render(<App />);
}

// fireEvent returns false when a handler called preventDefault, i.e. the browser would not insert a newline.
const key = (el: HTMLElement, init: KeyboardEventInit & { keyCode?: number } = {}) => {
  let notPrevented = true;
  act(() => void (notPrevented = fireEvent.keyDown(el, { key: "Enter", code: "Enter", ...init })));
  return notPrevented;
};
const flush = () => act(async () => {});
// Drops the fields that differ between two sends of the same thing.
const shape = (p: Record<string, unknown>, ...drop: string[]) => Object.fromEntries(Object.entries(p).filter(([k]) => !drop.includes(k)));

describe("Decision card own answer: keyboard", () => {
  const card = (id: string) => within(document.querySelector<HTMLElement>(`[data-decision-id="${id}"]`)!);
  const input = (id: string) => card(id).getByRole("textbox", { name: "Your own answer" }) as HTMLInputElement;

  it("Enter sends once, with the same payload as Send answer", async () => {
    await renderApp();
    fireEvent.change(input("s1"), { target: { value: "  Ask Paul  " } });
    await act(async () => fireEvent.click(card("s1").getByRole("button", { name: "Send answer" })));
    fireEvent.change(input("s2"), { target: { value: "  Ask Paul  " } });
    const field = input("s2");
    expect(key(field)).toBe(false);
    // The card is gone after the first Enter; a repeat on the detached field sends nothing more.
    key(field);
    await flush();

    expect(posted).toHaveLength(2);
    const [viaButton, viaEnter] = posted;
    expect(Object.keys(viaEnter)).toEqual(Object.keys(viaButton));
    expect(viaEnter).toMatchObject({ event: "decision.answered", decision_id: "s2", answer: "custom", answer_label: "Ask Paul", custom_text: "Ask Paul" });
    expect(shape(viaEnter, "decision_id", "answered_at")).toEqual(shape(viaButton, "decision_id", "answered_at"));
  });

  it("on a multi-select card, Enter sends the custom text exactly as Send answer does, ignoring picked options", async () => {
    await renderApp();
    for (const id of ["m1", "m2"]) {
      fireEvent.click(card(id).getByRole("button", { name: "Yes" }));
      fireEvent.change(input(id), { target: { value: "Both later" } });
    }
    await act(async () => fireEvent.click(card("m1").getByRole("button", { name: "Send answer" })));
    key(input("m2"));
    await flush();

    expect(posted).toHaveLength(2);
    const [viaButton, viaEnter] = posted;
    expect(viaEnter).toMatchObject({ decision_id: "m2", answer: "custom", custom_text: "Both later" });
    expect(shape(viaEnter, "decision_id", "answered_at")).toEqual(shape(viaButton, "decision_id", "answered_at"));
  });

  it("Enter with Shift, Cmd, Ctrl or Alt does nothing in the single-line field", async () => {
    await renderApp();
    const field = input("s1");
    fireEvent.change(field, { target: { value: "Ask Paul" } });
    for (const mod of ["shiftKey", "metaKey", "ctrlKey", "altKey"]) expect(key(field, { [mod]: true })).toBe(false);
    await flush();
    expect(posted).toHaveLength(0);
    expect(field.value).toBe("Ask Paul");
    expect(document.querySelector('[data-decision-id="s1"]')).not.toBeNull();
  });

  it("does not send while an IME is composing", async () => {
    await renderApp();
    const field = input("s1");
    fireEvent.change(field, { target: { value: "にほん" } });
    key(field, { isComposing: true });
    key(field, { keyCode: 229 });
    await flush();
    expect(posted).toHaveLength(0);
    expect(document.querySelector('[data-decision-id="s1"]')).not.toBeNull();
  });

  it("Enter on empty or whitespace-only text does nothing", async () => {
    await renderApp();
    const field = input("s1");
    key(field);
    fireEvent.change(field, { target: { value: "   \t " } });
    key(field);
    await flush();
    expect(posted).toHaveLength(0);
    expect(window.localStorage.getItem(STORAGE_KEY)).toBeNull();
    expect(document.querySelector('[data-decision-id="s1"]')).not.toBeNull();
  });
});
