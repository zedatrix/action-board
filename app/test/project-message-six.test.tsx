// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { CrmTab } from "../src/CrmTab";
import { crm } from "../src/data/crm";
import { documents } from "../src/data/documents";
import { documentsTestable } from "../src/data/documents-testable";
import { payroll } from "../src/data/payroll";
import { payrollTestable } from "../src/data/payroll-testable";
import type { Documents, Payroll, PayrollTestable } from "../src/data/types";
import { DocumentsTab } from "../src/DocumentsTab";
import type { BoardItem } from "../src/messages";
import { PayrollTab } from "../src/PayrollTab";

vi.mock("../src/data/crm", () => ({ crm: {} }));
vi.mock("../src/data/documents", () => ({ documents: {} }));
vi.mock("../src/data/documents-testable", () => ({ documentsTestable: {} }));
vi.mock("../src/data/payroll", () => ({ payroll: {} }));
vi.mock("../src/data/payroll-testable", () => ({ payrollTestable: {} }));
vi.mock("../src/data/board", () => ({
  board: { updated_at: "2026-12-15T13:00:00Z", decisions: [], glance: { waiting: [], tickets: [] } },
}));
vi.mock("../src/data/todos", () => ({ todos: { updated_at: "2026-12-15T13:00:00Z", items: [] } }));

const at = "2026-12-15T13:00:00.000Z";
const linear = "https://linear.app/rows/issue/";
const crmData: Documents = {
  updated_at: at,
  parent: { id: "SYM-108", title: "CRM pipeline", url: linear + "SYM-108" },
  counts: { done: 1, in_progress: 1, left: 3, total: 4 },
  tickets: [
    { id: "SYM-109", title: "Create CRM pipeline", url: linear + "SYM-109", status: "Done", status_type: "completed" },
    { id: "SYM-120", title: "Track contacts", url: linear + "SYM-120", status: "In Progress", status_type: "started", label: "Backend" },
  ],
};
const documentsData: Documents = {
  updated_at: at,
  parent: { id: "ROWS-5349", title: "Library Feature", url: linear + "ROWS-5349" },
  counts: { done: 0, in_progress: 1, left: 2, total: 2 },
  tickets: [{ id: "ROWS-5350", title: "List library documents", url: linear + "ROWS-5350", status: "In Review", status_type: "started" }],
};
const testable = (ticket: string, title: string, milestone: string): PayrollTestable => ({
  updated_at: at,
  items: [{ title, ticket, milestone, where: "/library", how_to_test: "Open it.", pr_url: "https://github.com/ROWSHR/rows-frontend/pull/1", added_at: at }],
});
const payrollData: Payroll = {
  updated_at: at,
  parent: { id: "ROWS-2628", url: linear + "ROWS-2628" },
  milestones: [
    { key: "M1", id: "ROWS-5684", title: "Pay runs", url: linear + "ROWS-5684", done: 1, in_progress: 1, left: 3, total: 4 },
    { key: "M2", id: "ROWS-5685", title: "Tax forms", url: linear + "ROWS-5685", done: 0, in_progress: 0, left: 2, total: 2 },
  ],
};

beforeEach(() => {
  Object.assign(crm, crmData);
  Object.assign(documents, documentsData);
  Object.assign(documentsTestable, testable("ROWS-5351", "Preview a document", "ROWS-5349"));
  Object.assign(payroll, payrollData);
  Object.assign(payrollTestable, testable("ROWS-6001", "Start a pay run", "ROWS-5684"));
  localStorage.clear();
  history.replaceState(null, "", "/");
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

const fakeRenderMessage = () => vi.fn((item: BoardItem) => (
  <button type="button" aria-label={`Message Six about ${item.item_title}`}>Message Six</button>
));
const sixButtons = () => screen.getAllByRole("button", { name: /^Message Six about / });
// Each row's item, in render order, once per row however often it re-rendered.
const items = (fn: ReturnType<typeof fakeRenderMessage>) =>
  [...new Map(fn.mock.calls.map(([item]) => [`${item.item_section}|${item.item_id}`, item])).values()];

it("CRM Project: one Message Six on the epic row and on each ticket row", () => {
  const renderMessage = fakeRenderMessage();
  render(<CrmTab renderMessage={renderMessage} />);

  expect(sixButtons()).toHaveLength(3);
  const epic = screen.getByRole("button", { name: "Message Six about SYM-108: CRM pipeline" });
  expect(epic.closest("th")?.getAttribute("scope")).toBe("row");
  for (const t of crmData.tickets) {
    const button = screen.getByRole("button", { name: `Message Six about ${t.id}: ${t.title}` });
    expect(button.closest("li")?.dataset.searchId).toBe(`ticket:${t.id}`);
  }
  expect(items(renderMessage)).toEqual([
    {
      item_section: "epic", item_id: "SYM-108", item_title: "SYM-108: CRM pipeline", item_link: linear + "SYM-108",
      item_status: "1 of 4 done", item_context: 'View: CRM Project. SYM-108 "CRM pipeline"',
    },
    {
      item_section: "ticket", item_id: "SYM-120", item_title: "SYM-120: Track contacts", item_link: linear + "SYM-120",
      item_status: "In Progress", item_context: 'View: CRM Project. SYM-120 "Track contacts"',
    },
    {
      item_section: "ticket", item_id: "SYM-109", item_title: "SYM-109: Create CRM pipeline", item_link: linear + "SYM-109",
      item_status: "Done", item_context: 'View: CRM Project. SYM-109 "Create CRM pipeline"',
    },
  ]);
});

it("Documents Project: Message Six on the epic, each ticket and each testable item, none on its PR tables", () => {
  const renderMessage = fakeRenderMessage();
  render(<DocumentsTab renderMessage={renderMessage} />);

  expect(sixButtons()).toHaveLength(3);
  const card = screen.getByRole("button", { name: "Message Six about ROWS-5351: Preview a document" }).closest("li");
  expect(card?.classList.contains("testable-item")).toBe(true);
  expect(items(renderMessage)).toEqual([
    expect.objectContaining({ item_section: "epic", item_id: "ROWS-5349", item_status: "0 of 2 done",
      item_context: 'View: Documents Project. ROWS-5349 "Library Feature"' }),
    expect.objectContaining({ item_section: "ticket", item_id: "ROWS-5350", item_status: "In Review",
      item_context: 'View: Documents Project. ROWS-5350 "List library documents"' }),
    {
      item_section: "ticket", item_id: "ROWS-5351", item_title: "ROWS-5351: Preview a document", item_link: linear + "ROWS-5351",
      item_context: 'View: Documents Project, Testable in the UI. ROWS-5351 "Preview a document"',
    },
  ]);
});

it("Payroll project: Message Six on each milestone row and each testable item, not on the total row", () => {
  const renderMessage = fakeRenderMessage();
  render(<PayrollTab renderMessage={renderMessage} />);

  expect(sixButtons()).toHaveLength(3);
  for (const m of payrollData.milestones) {
    const button = screen.getByRole("button", { name: `Message Six about ${m.id}: ${m.title}` });
    expect(button.closest("tr")?.dataset.searchId).toBe(`milestone:${m.id}`);
  }
  expect(within(document.querySelector("tfoot")!).queryByRole("button")).toBeNull();
  expect(items(renderMessage)).toEqual([
    {
      item_section: "milestone", item_id: "ROWS-5684", item_title: "ROWS-5684: Pay runs", item_link: linear + "ROWS-5684",
      item_status: "1 of 4 done", item_context: 'View: Payroll project. ROWS-5684 "Pay runs"',
    },
    expect.objectContaining({ item_section: "milestone", item_id: "ROWS-5685", item_status: "0 of 2 done" }),
    expect.objectContaining({ item_section: "ticket", item_id: "ROWS-6001",
      item_context: 'View: Payroll project, Testable in the UI. ROWS-6001 "Start a pay run"' }),
  ]);
});

it("renders no Message Six on the three tabs without a renderer", () => {
  render(<><CrmTab /><DocumentsTab /><PayrollTab /></>);
  expect(screen.queryByText("Message Six")).toBeNull();
});

it("sends from CRM ticket, CRM epic and Payroll milestone rows through the real item.message pipeline", async () => {
  vi.stubEnv("ACTION_BOARD_WEBHOOK_URL", "http://hook.test/six");
  const fetcher = vi.fn<typeof fetch>(async (url) => {
    if (url === "/__ab/webhook") return Response.json({ status: 204 });
    if (url === "/__ab/delivery-log") return new Response(null, { status: 204 });
    throw new TypeError("Direct fetch blocked");
  });
  vi.stubGlobal("fetch", fetcher);
  const { default: Tabs } = await import("../src/Tabs");
  render(<Tabs />);
  const sent = () => fetcher.mock.calls.filter(([url]) => url === "/__ab/webhook").map(([, init]) => JSON.parse(String(init?.body)));
  const send = async (name: string, text: string) => {
    const button = screen.getByRole("button", { name: `Message Six about ${name}` });
    fireEvent.click(button);
    const field = screen.getByRole("textbox", { name: `Message to Six about ${name}` });
    fireEvent.change(field, { target: { value: text } });
    fireEvent.keyDown(field, { key: "Enter", code: "Enter" });
    return button;
  };

  fireEvent.click(screen.getByRole("tab", { name: "CRM Project" }));
  const ticketButton = await send("SYM-120: Track contacts", "Who owns contacts?");
  expect(await within(ticketButton.closest("li")!).findByText(/^Sent to Six/)).toBeTruthy();
  expect(sent()[0]).toMatchObject({
    event: "item.message", item_section: "ticket", item_id: "SYM-120", item_title: "SYM-120: Track contacts",
    item_link: linear + "SYM-120", item_status: "In Progress",
    item_context: 'View: CRM Project. SYM-120 "Track contacts"', text: "Who owns contacts?",
  });

  const epicButton = await send("SYM-108: CRM pipeline", "Is the epic on track?");
  expect(await within(epicButton.closest("th")!).findByText(/^Sent to Six/)).toBeTruthy();
  expect(sent()[1]).toMatchObject({ item_section: "epic", item_id: "SYM-108", item_status: "1 of 4 done" });

  fireEvent.click(screen.getByRole("tab", { name: "Payroll project" }));
  const milestoneButton = await send("ROWS-5684: Pay runs", "Pay runs status?");
  expect(await within(milestoneButton.closest("th")!).findByText(/^Sent to Six/)).toBeTruthy();
  expect(sent()[2]).toMatchObject({
    item_section: "milestone", item_id: "ROWS-5684", item_context: 'View: Payroll project. ROWS-5684 "Pay runs"',
  });
  expect(sent()).toHaveLength(3);
});
