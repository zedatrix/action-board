// @vitest-environment jsdom
import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { documents } from "../src/data/documents";
import { documentsTestable } from "../src/data/documents-testable";
import type { Documents, DocumentsTicket } from "../src/data/types";
import { DocumentsTab } from "../src/DocumentsTab";

vi.mock("../src/data/documents", () => ({ documents: {} }));
vi.mock("../src/data/documents-testable", () => ({ documentsTestable: {} }));

const updated_at = "2026-12-02T13:00:00.000Z";
const linear = "https://linear.app/rows/issue/";
const parent = { id: "ROWS-5349", title: "Library Feature", url: linear + "ROWS-5349/library-feature" };
const ticket = (n: number, title: string, status_type: DocumentsTicket["status_type"], label: string): DocumentsTicket => ({
  id: `ROWS-${n}`, title, status_type, label, url: linear + `ROWS-${n}`,
  status: { started: "In Progress", backlog: "Backlog", unstarted: "To Do", completed: "Complete" }[status_type],
});
const data: Documents = {
  updated_at, parent, counts: { done: 1, in_progress: 2, left: 4, total: 5 },
  tickets: [
    ticket(1, "Create a preview drawer", "completed", "Front End"),
    ticket(21, "List library documents", "started", "Backend"),
    ticket(12, "Search the library", "unstarted", "Front End"),
    ticket(8, "Add permissions", "started", "Backend"),
    ticket(3, "Edit library details", "backlog", "Backend"),
  ],
};
const item = {
  title: "Test the preview drawer",
  where: "https://example.rowstest.com/library",
  how_to_test: "Open the preview drawer.",
  milestone: parent.id,
  ticket: "ROWS-1",
  pr_url: "https://github.com/ROWSHR/rows-frontend/pull/1",
  added_at: updated_at,
};

beforeEach(() => {
  Object.assign(documents, data);
  Object.assign(documentsTestable, { updated_at, items: [item] });
});
afterEach(cleanup);

describe("DocumentsTab", () => {
  it("shows the last update, epic link, counts, and accessible progress", () => {
    render(<DocumentsTab />);
    expect(screen.getByRole("heading", { name: "Documents Project 5 tickets" })).toBeTruthy();
    expect(screen.getByText(/Left includes in progress\. Duplicate and canceled tickets excluded\./)).toBeTruthy();
    const note = screen.getByText(/Left includes in progress/);
    expect(note.textContent).toContain("Last updated Dec 2, 2026, 8:00 AM ET");
    expect(note.querySelector("time")?.dateTime).toBe(updated_at);
    expect(within(note).getByRole("link", { name: parent.id }).getAttribute("href")).toBe(parent.url);
    const table = screen.getByRole("table");
    expect(within(table).getAllByRole("columnheader").map((h) => h.textContent)).toEqual(["Epic", "Done", "In progress", "Left", "Total"]);
    expect(within(table).getAllByRole("row")).toHaveLength(2);
    expect(within(table).getAllByRole("cell").map((c) => c.textContent)).toEqual(["1", "2", "4", "5"]);
    const header = within(table).getByRole("rowheader");
    const epic = within(header).getByRole("link", { name: "ROWS-5349 Library Feature" });
    expect(epic.getAttribute("href")).toBe(parent.url);
    expect(epic.getAttribute("target")).toBe("_blank");
    const bar = screen.getByRole("progressbar", { name: "Documents project progress" });
    expect(header.contains(bar)).toBe(true);
    expect(bar.getAttribute("aria-valuemin")).toBe("0");
    expect(bar.getAttribute("aria-valuemax")).toBe("5");
    expect(bar.getAttribute("aria-valuenow")).toBe("1");
    expect(within(header).getByText("1 of 5 done (20%)")).toBeTruthy();
  });

  it("shows ticket links, titles, status chips and labels in status and numeric id order", () => {
    render(<DocumentsTab />);
    expect(screen.getByRole("heading", { name: "Tickets" })).toBeTruthy();
    const rows = within(document.querySelector<HTMLElement>(".documents-tickets")!).getAllByRole("listitem");
    expect(rows.map((row) => {
      const link = within(row).getByRole("link");
      expect(link.getAttribute("href")).toBe(linear + link.textContent);
      expect(link.getAttribute("target")).toBe("_blank");
      return [link.textContent, ...Array.from(row.querySelectorAll("span"), (el) => el.textContent)];
    })).toEqual([
      ["ROWS-8", "Add permissions", "In progress", "Backend"],
      ["ROWS-21", "List library documents", "In progress", "Backend"],
      ["ROWS-3", "Edit library details", "To Do", "Backend"],
      ["ROWS-12", "Search the library", "To Do", "Front End"],
      ["ROWS-1", "Create a preview drawer", "Done", "Front End"],
    ]);
    expect(document.querySelectorAll(".documents-status")).toHaveLength(5);
  });

  it("puts the epic and tickets beside Testable with Pull requests full width below", () => {
    const { container } = render(<DocumentsTab />);
    const main = container.querySelector("main.payroll")!;
    const kids = Array.from(main.children).map((c) => c.className);
    expect(kids).toEqual(["payroll-milestones", "project-details", "project-prs"]);
    const details = main.querySelector(".project-details")!;
    expect(Array.from(details.children, (c) => c.className)).toEqual(["testable"]);
    expect(main.lastElementChild?.getAttribute("data-section")).toBe("documents-prs");
  });

  it("uses the shared Testable section with the epic and full testing URL", () => {
    render(<DocumentsTab />);
    const testable = within(screen.getByRole("region", { name: "Testable in the UI 1" }));
    expect(testable.getByText(item.title)).toBeTruthy();
    expect(testable.getByText(item.how_to_test)).toBeTruthy();
    expect(testable.getByRole("link", { name: item.where }).getAttribute("href")).toBe(item.where);
    expect(testable.getByRole("link", { name: "Epic Library Feature" }).getAttribute("href")).toBe(parent.url);
  });

  it("shows both empty states and zero progress", () => {
    Object.assign(documents, { tickets: [], counts: { done: 0, in_progress: 0, left: 0, total: 0 } });
    Object.assign(documentsTestable, { items: [] });
    render(<DocumentsTab />);
    expect(screen.getByText("No tickets yet.")).toBeTruthy();
    const header = within(screen.getByRole("table")).getByRole("rowheader");
    expect(within(header).getByText("0 of 0 done (0%)")).toBeTruthy();
    expect(within(header).getByRole("progressbar", { name: "Documents project progress" }).getAttribute("aria-valuenow")).toBe("0");
    expect(screen.getByRole("region", { name: "Testable in the UI 0" })).toBeTruthy();
    expect(screen.getByText("Nothing testable yet.")).toBeTruthy();
  });
});
