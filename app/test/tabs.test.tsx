// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { SettingStatus } from "../server/settings.mjs";
import { brachieHotfixes } from "../src/data/brachie-hotfixes";
import type { Board } from "../src/data/types";
import { feedOf, feedPr } from "./feed-pr";


// A small board instead of the real board.ts; the Board tab only has to show it.
vi.mock("../src/data/board", () => ({
  board: {
    updated_at: "2026-11-10T09:00:00.000Z",
    decisions: [
      {
        id: "single",
        card_ref: null,
        question: "Question single?",
        what_happens_after: "Something happens.",
        options: [{ id: "yes", label: "Yes" }],
        created_at: "2026-11-10T09:00:00.000Z",
      },
      {
        id: "archived",
        card_ref: null,
        question: "Question archived?",
        what_happens_after: "Something happens.",
        options: [{ id: "later", label: "Next Tuesday" }],
        created_at: "2026-11-10T09:00:00.000Z",
        answer: { answer: "later", answer_label: "Next Tuesday", answered_by: "chat", answered_at: "2026-11-10T10:00:00.000Z" },
      },
    ],
    glance: { waiting: [], tickets: [] },
  } satisfies Board,
}));

vi.mock("../src/data/todos", () => {
  const at = "2026-11-10T09:00:00.000Z";
  const defaults = { priority: "medium", comments: [], created_at: at, updated_at: at };
  return { todos: { updated_at: at, items: [
    { ...defaults, id: "parent", name: "Plan migration" },
    { ...defaults, id: "sub", name: "Verify cutover", parent_id: "parent" },
    { ...defaults, id: "done", name: "Write rollout plan", done_at: at },
  ] } };
});

beforeEach(() => {
  window.localStorage.clear();
  window.history.replaceState(null, "", "/");
  vi.stubEnv("ACTION_BOARD_WEBHOOK_URL", "");
  vi.stubGlobal("fetch", vi.fn(() => Promise.reject(new Error("no network in tests"))));
});
afterEach(() => {
  cleanup();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

async function renderTabs() {
  const { default: Tabs } = await import("../src/Tabs");
  render(<Tabs />);
}
const tab = (name: string) => screen.getByRole("tab", { name });
const selected = () => screen.getAllByRole("tab").filter((t) => t.getAttribute("aria-selected") === "true").map((t) => t.textContent);

describe("Tabs", () => {
  it("shows the Board by default, with the payroll table hidden", async () => {
    await renderTabs();
    expect(screen.getByRole("tablist").getAttribute("aria-label")).toBe("Views");
    expect(screen.getAllByRole("tab").map((t) => t.textContent)).toEqual(["Board", "PRs", "Payroll project", "Documents Project", "CRM Project", brachieHotfixes.title, "Holds", "Usage", "Settings"]);
    expect(selected()).toEqual(["Board"]);
    expect(tab("Board").tabIndex).toBe(0);
    expect(tab("PRs").tabIndex).toBe(-1);
    expect(tab("Payroll project").tabIndex).toBe(-1);
    expect(screen.queryByRole("tab", { name: "Documents" })).toBeNull();
    expect(tab("Documents Project").tabIndex).toBe(-1);
    expect(tab("Documents Project").getAttribute("aria-controls")).toBe("panel-documents");
    expect(tab("PRs").getAttribute("aria-controls")).toBe("panel-prs");
    // The to-do list sits on the Board; the PR sections are on the hidden PRs tab.
    expect(document.getElementById("panel-board")!.querySelector(".todos")).not.toBeNull();
    expect(screen.queryByRole("heading", { name: /^Hotfixes/ })).toBeNull();
    expect(screen.getByRole("heading", { name: /Needs you\s*1/ })).toBeTruthy();
    expect(document.querySelector('[data-decision-id="single"]')).not.toBeNull();
    expect(screen.queryByRole("table")).toBeNull();
    expect(screen.getByRole("tabpanel").id).toBe("panel-board");
    expect(window.location.hash).toBe("");
  });

  it("shares the active holds count between the Board, tab label and panel", async () => {
    const fetcher = vi.mocked(window.fetch);
    fetcher.mockImplementation(async (url) => {
      if (url === "/__ab/holds") return Response.json({ holds: [] });
      return new Response(null, { status: 404 });
    });
    await renderTabs();
    const link = await screen.findByRole("link", { name: "0 active holds" });
    expect(tab("Holds (0)")).toBeTruthy();
    fireEvent.click(link);
    expect(selected()).toEqual(["Holds (0)"]);
    expect(window.location.hash).toBe("#holds");
    expect(screen.getByRole("heading", { name: "0 active holds" })).toBeTruthy();
    expect(fetcher.mock.calls.filter(([url]) => url === "/__ab/holds")).toHaveLength(1);
  });

  it("switches to Payroll project and back, keeping the choice in the hash", async () => {
    await renderTabs();
    fireEvent.click(tab("Payroll project"));
    expect(selected()).toEqual(["Payroll project"]);
    expect(window.location.hash).toBe("#payroll");
    expect(screen.getByRole("table")).toBeTruthy();
    expect(screen.getByRole("tabpanel").id).toBe("panel-payroll");
    expect(screen.queryByRole("heading", { name: /Needs you/ })).toBeNull();
    // The Board stays mounted while hidden, so its state survives the switch.
    expect(document.querySelector('[data-decision-id="single"]')).not.toBeNull();

    fireEvent.click(tab("Board"));
    expect(selected()).toEqual(["Board"]);
    expect(window.location.hash).toBe("");
    expect(window.location.pathname).toBe("/");
    expect(screen.queryByRole("table")).toBeNull();
  });

  it("switches to PRs and back, keeping the choice in the hash and the Board mounted", async () => {
    await renderTabs();
    fireEvent.click(tab("PRs"));
    expect(selected()).toEqual(["PRs"]);
    expect(window.location.hash).toBe("#prs");
    expect(screen.getByRole("tabpanel").id).toBe("panel-prs");
    expect(screen.getAllByRole("heading", { level: 3 }).map((h) => h.textContent?.replace(/\s+/g, " ").trim())).toEqual(["Tier 3 Reviews 0"]);
    expect(screen.queryByRole("heading", { name: /Needs you/ })).toBeNull();
    expect(screen.queryByRole("table")).toBeNull();
    expect(document.querySelector('[data-decision-id="single"]')).not.toBeNull();

    fireEvent.click(tab("Board"));
    expect(selected()).toEqual(["Board"]);
    expect(window.location.hash).toBe("");
    expect(screen.queryByRole("heading", { name: /^Hotfixes/ })).toBeNull();
  });

  it.each(["#prs", "#prs/tier3"])("opens on PRs when the page loads with %s", async (hash) => {
    window.history.replaceState(null, "", "/" + hash);
    await renderTabs();
    expect(selected()).toEqual(["PRs"]);
    expect(screen.getByRole("heading", { name: /^Tier 3 Reviews/ })).toBeTruthy();
  });

  it("opens on Payroll project when the page loads with #payroll", async () => {
    window.history.replaceState(null, "", "/#payroll");
    await renderTabs();
    expect(selected()).toEqual(["Payroll project"]);
    expect(screen.getByRole("table")).toBeTruthy();
  });

  it("opens Documents Project by hash and by clicking its tab", async () => {
    window.history.replaceState(null, "", "/#documents");
    await renderTabs();
    expect(selected()).toEqual(["Documents Project"]);
    expect(screen.getByRole("heading", { name: /Documents Project/ })).toBeTruthy();
    fireEvent.click(tab("Board"));
    fireEvent.click(tab("Documents Project"));
    expect(window.location.hash).toBe("#documents");
    expect(screen.getByRole("tabpanel").id).toBe("panel-documents");
    expect(screen.getAllByRole("region", { name: /Testable in the UI/ })).toHaveLength(1);
  });

  it("opens CRM Project by hash and by clicking its tab", async () => {
    window.history.replaceState(null, "", "/#crm");
    await renderTabs();
    expect(selected()).toEqual(["CRM Project"]);
    expect(screen.getByRole("heading", { name: /^CRM Project/ })).toBeTruthy();
    fireEvent.click(tab("Board"));
    fireEvent.click(tab("CRM Project"));
    expect(window.location.hash).toBe("#crm");
    expect(screen.getByRole("tabpanel", { name: "CRM Project" }).id).toBe("panel-crm");
  });

  it("opens the tracked hotfix tab by hash, with the shared Message Six on every listed row", async () => {
    const rows = brachieHotfixes.prs.length + brachieHotfixes.tickets.length;
    window.history.replaceState(null, "", "/#brachie");
    await renderTabs();
    expect(selected()).toEqual([brachieHotfixes.title]);
    const panel = screen.getByRole("tabpanel", { name: brachieHotfixes.title });
    expect(panel.id).toBe("panel-brachie");
    expect(within(panel).getByRole("heading", { name: (name) => name.startsWith(`${brachieHotfixes.title} ${rows} items`) })).toBeTruthy();
    expect(within(panel).getAllByRole("button", { name: /^Message Six about / })).toHaveLength(rows);
  });

  it("masks the Linear key on the Settings tab, including after save and during replace", async () => {
    const key = "LINEAR_API_KEY";
    const secret = "lin_api_entered_in_ui";
    const setting: SettingStatus = {
      key, label: "Linear API key", description: "Read-only Linear personal API key.", secret: true, set: false, source: null,
    };
    const fetch = vi.mocked(window.fetch);
    fetch.mockImplementation(async (url, init) => {
      if (url !== "/__ab/settings") return new Response(null, { status: 404 });
      const saved = init?.method === "POST";
      return Response.json({ ok: true, settings: [{ ...setting, set: saved, source: saved ? "settings" : null }] });
    });

    window.history.replaceState(null, "", "/#settings");
    await renderTabs();
    expect(selected()).toEqual(["Settings"]);
    expect(await screen.findByText("Not set")).toBeTruthy();
    const field = screen.getByLabelText<HTMLInputElement>("Linear API key", { selector: "input" });
    expect(field.type).toBe("password");
    expect(field.autocomplete).toBe("off");

    fireEvent.change(field, { target: { value: secret } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(await screen.findByText("Set")).toBeTruthy();
    expect(screen.getByText("from settings file")).toBeTruthy();
    expect(field.value).toBe("");
    expect(screen.getByRole("tabpanel").querySelector("input")).toBeNull();
    expect(document.body.innerHTML).not.toContain(secret);
    expect(window.location.href).not.toContain(secret);
    expect(JSON.stringify(window.localStorage)).not.toContain(secret);
    expect(fetch).toHaveBeenCalledWith("/__ab/settings", expect.objectContaining({ method: "POST", body: JSON.stringify({ key, value: secret }) }));

    const clear = screen.getByRole("button", { name: "Clear" }) as HTMLButtonElement;
    expect(clear.disabled).toBe(false);
    fireEvent.click(screen.getByRole("button", { name: "Replace" }));
    const replacement = screen.getByLabelText<HTMLInputElement>("Linear API key", { selector: "input" });
    expect(replacement.type).toBe("password");
    expect(replacement.value).toBe("");
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.getByRole("tabpanel").querySelector("input")).toBeNull();

    fireEvent.click(clear);
    expect(await screen.findByText("Not set")).toBeTruthy();
    expect(fetch).toHaveBeenCalledWith("/__ab/settings", expect.objectContaining({ method: "DELETE", body: JSON.stringify({ key }) }));
  });

  it("disables Clear for an environment secret and displays editable non-secret values", async () => {
    const setting: SettingStatus = {
      key: "BOARD_TITLE", label: "Board title", description: "The title of the board.", secret: false, set: true, source: "settings", value: "Old title",
    };
    vi.mocked(window.fetch).mockImplementation(async (url, init) => {
      if (url !== "/__ab/settings") return new Response(null, { status: 404 });
      return Response.json({ ok: true, settings: [{
        key: "LINEAR_API_KEY", label: "Linear API key", description: "Read-only Linear personal API key.", secret: true, set: true, source: "env",
      }, { ...setting, value: init?.method === "POST" ? "New title" : setting.value }] });
    });
    await renderTabs();
    fireEvent.click(tab("Settings"));
    expect(await screen.findByText("from environment")).toBeTruthy();
    expect(screen.getByText("Environment values can only be cleared outside the board.")).toBeTruthy();
    const clear = screen.getAllByRole<HTMLButtonElement>("button", { name: "Clear" });
    expect(clear.map((button) => button.disabled)).toEqual([true, false]);
    const field = screen.getByRole<HTMLInputElement>("textbox", { name: "Board title" });
    expect(field.value).toBe("Old title");
    fireEvent.change(field, { target: { value: "  New title  " } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(screen.getByRole<HTMLInputElement>("textbox", { name: "Board title" }).value).toBe("New title"));
  });

  it("follows a hash change, and any other hash means Board", async () => {
    await renderTabs();
    await act(async () => {
      window.location.hash = "#payroll";
      window.dispatchEvent(new HashChangeEvent("hashchange"));
    });
    expect(selected()).toEqual(["Payroll project"]);
    await act(async () => {
      window.location.hash = "#prs";
      window.dispatchEvent(new HashChangeEvent("hashchange"));
    });
    expect(selected()).toEqual(["PRs"]);
    await act(async () => {
      window.location.hash = "#other";
      window.dispatchEvent(new HashChangeEvent("hashchange"));
    });
    expect(selected()).toEqual(["Board"]);
  });

  it("moves between tabs with the arrow keys, Home and End", async () => {
    await renderTabs();
    tab("Board").focus();
    fireEvent.keyDown(tab("Board"), { key: "ArrowRight" });
    expect(selected()).toEqual(["PRs"]);
    expect(document.activeElement).toBe(tab("PRs"));
    fireEvent.keyDown(tab("PRs"), { key: "ArrowRight" });
    expect(selected()).toEqual(["Payroll project"]);
    expect(document.activeElement).toBe(tab("Payroll project"));
    fireEvent.keyDown(tab("Payroll project"), { key: "ArrowRight" });
    expect(selected()).toEqual(["Documents Project"]);
    expect(document.activeElement).toBe(tab("Documents Project"));
    fireEvent.keyDown(tab("Documents Project"), { key: "ArrowRight" });
    expect(selected()).toEqual(["CRM Project"]);
    expect(document.activeElement).toBe(tab("CRM Project"));
    fireEvent.keyDown(tab("CRM Project"), { key: "ArrowRight" });
    expect(selected()).toEqual([brachieHotfixes.title]);
    fireEvent.keyDown(tab(brachieHotfixes.title), { key: "ArrowRight" });
    expect(selected()).toEqual(["Holds"]);
    expect(document.activeElement).toBe(tab("Holds"));
    fireEvent.keyDown(tab("Holds"), { key: "ArrowRight" });
    expect(selected()).toEqual(["Usage"]);
    fireEvent.keyDown(tab("Usage"), { key: "ArrowRight" });
    expect(selected()).toEqual(["Settings"]);
    fireEvent.keyDown(tab("Settings"), { key: "ArrowRight" });
    expect(selected()).toEqual(["Board"]);
    fireEvent.keyDown(tab("Board"), { key: "ArrowLeft" });
    expect(selected()).toEqual(["Settings"]);
    fireEvent.keyDown(tab("Settings"), { key: "Home" });
    expect(selected()).toEqual(["Board"]);
    fireEvent.keyDown(tab("Board"), { key: "End" });
    expect(selected()).toEqual(["Settings"]);
    fireEvent.keyDown(tab("Settings"), { key: "Home" });
    expect(selected()).toEqual(["Board"]);
    expect(document.activeElement).toBe(tab("Board"));
  });

  it("opens tabs with Cmd-1..9 in tab order, keeping the hash", async () => {
    await renderTabs();
    fireEvent.keyDown(window, { key: "2", metaKey: true });
    expect(selected()).toEqual(["PRs"]);
    expect(window.location.hash).toBe("#prs");
    fireEvent.keyDown(window, { key: "1", metaKey: true });
    expect(selected()).toEqual(["Board"]);
    expect(window.location.hash).toBe("");
    fireEvent.keyDown(document.body, { key: "3", metaKey: true });
    expect(selected()).toEqual(["Payroll project"]);
    expect(window.location.hash).toBe("#payroll");
    fireEvent.keyDown(window, { key: "4", metaKey: true });
    expect(selected()).toEqual(["Documents Project"]);
    expect(window.location.hash).toBe("#documents");
    fireEvent.keyDown(window, { key: "5", metaKey: true });
    expect(selected()).toEqual(["CRM Project"]);
    expect(window.location.hash).toBe("#crm");
    fireEvent.keyDown(window, { key: "6", metaKey: true });
    expect(selected()).toEqual([brachieHotfixes.title]);
    expect(window.location.hash).toBe("#brachie");
    fireEvent.keyDown(window, { key: "7", metaKey: true });
    expect(selected()).toEqual(["Holds"]);
    expect(window.location.hash).toBe("#holds");
    fireEvent.keyDown(window, { key: "8", metaKey: true });
    expect(selected()).toEqual(["Usage"]);
    expect(window.location.hash).toBe("#usage");
    fireEvent.keyDown(window, { key: "9", metaKey: true });
    expect(selected()).toEqual(["Settings"]);
    expect(window.location.hash).toBe("#settings");
    fireEvent.keyDown(window, { key: "1" });
    expect(selected()).toEqual(["Settings"]);
  });

  it("ignores Cmd-digits while a field has focus", async () => {
    await renderTabs();
    const input = document.createElement("input");
    document.body.appendChild(input);
    input.focus();
    fireEvent.keyDown(input, { key: "2", metaKey: true });
    expect(selected()).toEqual(["Board"]);
    fireEvent.keyDown(window, { key: "2", metaKey: true });
    expect(selected()).toEqual(["Board"]);
    expect(window.actionBoardTabs!.select(1)).toBe(false);
    expect(selected()).toEqual(["Board"]);
    input.remove();
  });

  it("exposes the tabs to the desktop app as window.actionBoardTabs", async () => {
    await renderTabs();
    const api = window.actionBoardTabs!;
    expect(api.labels()).toEqual(screen.getAllByRole("tab").map((t) => t.textContent));
    act(() => {
      expect(api.select(1)).toBe(true);
    });
    expect(selected()).toEqual(["PRs"]);
    expect(window.location.hash).toBe("#prs");
    expect(api.labels().slice(3)).toEqual(["Documents Project", "CRM Project", brachieHotfixes.title, "Holds", "Usage", "Settings"]);
    act(() => {
      expect(api.select(3)).toBe(true);
    });
    expect(selected()).toEqual(["Documents Project"]);
    expect(window.location.hash).toBe("#documents");
    act(() => {
      expect(api.select(8)).toBe(true);
    });
    expect(api.select(9)).toBe(false);
    expect(api.select(-1)).toBe(false);
    expect(selected()).toEqual(["Settings"]);
    cleanup();
    expect(window.actionBoardTabs).toBeUndefined();
  });

  it.each([
    { platform: "MacIntel", modifier: { metaKey: true } },
    { platform: "Linux x86_64", modifier: { ctrlKey: true } },
  ])("opens search from an editor and leaves native find available on $platform", async ({ platform, modifier }) => {
    vi.spyOn(navigator, "platform", "get").mockReturnValue(platform);
    await renderTabs();
    const editor = screen.getByRole("textbox", { name: "Your own answer" });
    editor.focus();
    expect(fireEvent.keyDown(editor, { key: "f", ...modifier })).toBe(true);
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(fireEvent.keyDown(editor, { key: "k", ...modifier })).toBe(false);
    const search = screen.getByRole("combobox", { name: "Search the board" });
    expect(document.activeElement).toBe(search);
    fireEvent.keyDown(search, { key: "Escape" });
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(document.activeElement).toBe(editor);
  });

  it("selects and reveals a historical card from another tab, then follows a clicked payroll result", async () => {
    await renderTabs();
    fireEvent.click(tab("PRs"));
    fireEvent.keyDown(window, { key: "k", ctrlKey: true });
    const search = screen.getByRole("combobox", { name: "Search the board" });
    fireEvent.change(search, { target: { value: "Question" } });
    const archived = screen.getByRole("option", { name: /Decision history.*Question archived/ });
    fireEvent.keyDown(search, { key: "ArrowUp" });
    expect(archived.getAttribute("aria-selected")).toBe("true");
    fireEvent.keyDown(search, { key: "ArrowDown" });
    expect(archived.getAttribute("aria-selected")).toBe("false");
    fireEvent.keyDown(search, { key: "ArrowDown" });
    fireEvent.keyDown(search, { key: "Enter" });
    expect(selected()).toEqual(["Board"]);
    const card = document.querySelector<HTMLElement>('[data-search-id="decision:archived"]')!;
    expect(card.closest("details")?.open).toBe(true);
    expect(card.textContent).toContain("Answer: Next Tuesday");
    await waitFor(() => expect(card.classList.contains("search-highlight")).toBe(true));
    expect(document.activeElement).toBe(card);

    act(() => window.actionBoardSearch!());
    fireEvent.change(screen.getByRole("combobox"), { target: { value: "all milestones" } });
    fireEvent.click(screen.getByRole("option", { name: /Payroll project.*All milestones/ }));
    expect(selected()).toEqual(["Payroll project"]);
    const totals = document.querySelector<HTMLElement>('[data-search-id="payroll-total"]')!;
    await waitFor(() => expect(totals.classList.contains("search-highlight")).toBe(true));
  });

  it("reveals a subtask and a completed to-do from search results", async () => {
    await renderTabs();
    fireEvent.click(tab("Payroll project"));
    fireEvent.keyDown(window, { key: "k", ctrlKey: true });
    fireEvent.change(screen.getByRole("combobox"), { target: { value: "cutover" } });
    fireEvent.click(screen.getByRole("option", { name: /Board.*To-do.*Verify cutover/ }));
    expect(selected()).toEqual(["Board"]);
    expect(screen.getByRole("button", { name: "Plan migration" }).getAttribute("aria-expanded")).toBe("true");
    const subtask = document.querySelector('[data-search-id="todo:sub"]')!;
    await waitFor(() => expect(subtask.classList.contains("search-highlight")).toBe(true));

    fireEvent.keyDown(window, { key: "k", ctrlKey: true });
    fireEvent.change(screen.getByRole("combobox"), { target: { value: "rollout" } });
    fireEvent.click(screen.getByRole("option", { name: /Done to-dos.*Write rollout plan/ }));
    const done = document.querySelector('[data-search-id="todo:done"]')!;
    await waitFor(() => expect(done.closest("details")?.open).toBe(true));
    expect(done.classList.contains("search-highlight")).toBe(true);
  });

  it("finds a PR loaded only in the GitHub feed and opens its review details", async () => {
    const pr = feedPr(712, { unresolved: [{ author: "reviewer", path: "index.ts", body: "Validate the cutoff", url: "" }] });
    vi.mocked(window.fetch).mockImplementation(async (url) => new Response(
      String(url) === "/__ab/feed" ? JSON.stringify(feedOf([pr])) : null,
      { status: String(url) === "/__ab/feed" ? 200 : 404 },
    ));
    await renderTabs();
    fireEvent.keyDown(window, { key: "k", ctrlKey: true });
    fireEvent.change(screen.getByRole("combobox"), { target: { value: "#712 cutoff" } });
    const result = await screen.findByRole("option", { name: /PRs.*Additional GitHub PRs.*PR 712/ });
    fireEvent.click(result);
    expect(selected()).toEqual(["PRs"]);
    const row = screen.getByText("Validate the cutoff").closest(".row")!;
    expect(window.location.hash).toBe("#prs/additional");
    expect(row.closest("[hidden]")).toBeNull();
    await waitFor(() => expect(row.classList.contains("search-highlight")).toBe(true));
  });
});
