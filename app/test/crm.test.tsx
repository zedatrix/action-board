// @vitest-environment jsdom
import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { CrmTab } from "../src/CrmTab";
import { crm } from "../src/data/crm";
import type { Documents, DocumentsTicket } from "../src/data/types";
import { SearchContext } from "../src/searchContext";

vi.mock("../src/data/crm", () => ({ crm: {} }));

const linear = "https://linear.app/rows/issue/";
const parent = { id: "SYM-108", title: "CRM pipeline", url: linear + "SYM-108/crm-pipeline" };
const ticket = (n: number, title: string, status_type: DocumentsTicket["status_type"]): DocumentsTicket => ({
  id: `SYM-${n}`, title, status_type, url: linear + `SYM-${n}`,
  status: { started: "In Progress", backlog: "Backlog", unstarted: "To Do", completed: "Done" }[status_type],
});
const data: Documents = {
  updated_at: "2026-12-09T00:00:00.000Z",
  parent,
  counts: { done: 1, in_progress: 2, left: 3, total: 4 },
  tickets: [
    ticket(109, "Create CRM pipeline", "completed"),
    ticket(120, "Track contacts", "started"),
    ticket(110, "Gather account details", "backlog"),
    ticket(112, "Send follow-up", "started"),
  ],
};

beforeEach(() => {
  Object.assign(crm, data);
});
afterEach(cleanup);

it("shows the CRM epic, counts and progress with tickets in status and numeric order", () => {
  render(<CrmTab />);
  expect(screen.getByRole("heading", { name: "CRM Project 4 tickets" })).toBeTruthy();
  const main = screen.getByRole("main");
  expect(Array.from(main.children, (child) => child.getAttribute("data-search-id"))).toEqual(["crm-project"]);
  const table = within(main).getByRole("table");
  expect(within(table).getAllByRole("cell").map((cell) => cell.textContent)).toEqual(["1", "2", "3", "4"]);
  expect(within(table).getByRole("link", { name: "SYM-108 CRM pipeline" }).getAttribute("href")).toBe(parent.url);
  expect(within(table).getByRole("progressbar", { name: "CRM project progress" }).getAttribute("aria-valuenow")).toBe("1");
  expect(within(main).getAllByRole("listitem").map((row) => {
    const link = within(row).getByRole("link");
    expect(link.getAttribute("href")).toBe(linear + link.textContent);
    expect(link.getAttribute("target")).toBe("_blank");
    return link.textContent;
  })).toEqual(["SYM-112", "SYM-120", "SYM-110", "SYM-109"]);
});

it("registers the epic and child tickets for CRM search", () => {
  const register = vi.fn(() => () => {});
  render(
    <SearchContext.Provider value={{ register, target: null }}>
      <CrmTab />
    </SearchContext.Provider>,
  );
  expect(register).toHaveBeenCalledTimes(1);
  expect(register).toHaveBeenCalledWith([
    expect.objectContaining({ tab: "crm", id: "crm-project", section: "Epic", title: parent.title }),
    expect.objectContaining({ tab: "crm", id: "ticket:SYM-112", section: "Tickets", title: "Send follow-up" }),
    expect.objectContaining({ tab: "crm", id: "ticket:SYM-120", section: "Tickets", title: "Track contacts" }),
    expect.objectContaining({ tab: "crm", id: "ticket:SYM-110", section: "Tickets", title: "Gather account details" }),
    expect.objectContaining({ tab: "crm", id: "ticket:SYM-109", section: "Tickets", title: "Create CRM pipeline" }),
  ]);
});
