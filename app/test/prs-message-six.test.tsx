// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { Board } from "../src/data/types";
import type { BoardItem } from "../src/messages";
import { PrsTab } from "../src/PrsTab";
import { selectPrView, withPrs } from "./board-with-prs";
import { feedOf, feedPr, tier3Pr } from "./feed-pr";

vi.mock("../src/PrFeedContext", async (importOriginal) => ({
  ...await importOriginal<typeof import("../src/PrFeedContext")>(),
  useSharedPrFeed: () => ({ feed, hotfixState: { hidden: new Set(), error: "", clear: vi.fn() } }),
}));
vi.mock("../src/data/payroll-testable", () => ({ payrollTestable: { items: [] } }));
vi.mock("../src/data/board", () => ({
  board: { updated_at: "2026-12-02T13:00:00Z", decisions: [], glance },
}));

const tier3 = tier3Pr(9091, { title: "Audit totals", ci: "passing" });
const hotfix = feedPr(9092, { title: "Fix tax codes", base: "main", author: "Vlad" });
const review = feedPr(9093, { title: "Show alerts", author: "Avi", mine: false });
const regular = feedPr(9094, { title: "Update docs" });
const crm = feedPr(9095, { title: "Add contacts", repo: "crm", link: "https://github.com/ROWSHR/crm/pull/9095" });
const additional = feedPr(9096, { title: "Add exports" });
const orphan = feedPr(9097, { title: "Fix dates", base: "main" });
const ticket = { id: "ROWS-9098", title: "Plan rollout", status: "In Review", link: "https://linear.app/rows/issue/ROWS-9098" };
const hotfixTicket = { id: "ROWS-9099", url: "https://linear.app/rows/issue/ROWS-9099" };
const waiting = ({ title, link, base }: typeof regular) => ({ title, link, base, who: "QA" });
const glance: Board["glance"] = {
  waiting: [regular, crm, orphan].map(waiting),
  others: [{ title: review.title, author: review.author, link: review.link, who: "Your review requested" }],
  tickets: [ticket],
};
const feed = feedOf([hotfix, additional], {
  tier3_reviews: [tier3],
  hotfix_tickets: [{
    ...hotfixTicket, title: hotfix.title, status: "In Progress", completed: false,
    prs: [{ ...hotfix, repo: "rows-backend", state: "OPEN" }],
  }],
});

beforeEach(() => {
  history.replaceState(null, "", "/#prs");
  localStorage.clear();
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

it("renders Message Six in each view with the PR or ticket context", () => {
  const renderMessage = vi.fn((item: BoardItem) => (
    <button aria-label={`Message Six about ${item.item_title}`}>Message Six</button>
  ));
  render(<div id="panel-prs"><PrsTab glance={glance} renderMessage={renderMessage} /></div>);
  expect(screen.getByRole("columnheader", { name: "Six" })).toBeTruthy();

  const views = [
    [/^Tier 3 Reviews/, ["rows-backend #9091: Audit totals"]],
    [/^Hotfixes/, ["rows-backend #9092: Fix tax codes", "rows-backend #9097: Fix dates"]],
    [/^Review requests/, ["rows-backend #9093: Show alerts"]],
    [/^Non-payroll PRs/, ["rows-backend #9094: Update docs"]],
    [/^Tickets with no PR yet/, ["ROWS-9098: Plan rollout"]],
    [/^Other repos/, ["crm #9095: Add contacts"]],
    [/^Additional GitHub PRs/, ["rows-backend #9096: Add exports"]],
  ] as const;
  for (const [name, titles] of views) {
    const view = within(selectPrView(name));
    expect(view.getAllByRole("button", { name: /^Message Six about / })).toHaveLength(titles.length);
    for (const title of titles) {
      const button = view.getByRole("button", { name: `Message Six about ${title}` });
      expect(button.closest("tr, li.row, li[data-hotfix-pr]")).toBeTruthy();
    }
  }

  const items = renderMessage.mock.calls.map(([item]) => item);
  expect(items).toEqual(expect.arrayContaining([
    expect.objectContaining({
      item_section: "pr", item_id: "rows-backend#9091", item_title: "rows-backend #9091: Audit totals",
      item_link: tier3.link, item_status: "CI passing", item_who: tier3.author,
      item_context: 'View: Tier 3 Reviews. rows-backend #9091 "Audit totals"',
    }),
    expect.objectContaining({
      item_section: "pr", item_id: "rows-backend#9092", item_title: "rows-backend #9092: Fix tax codes",
      item_status: "open", item_who: "Vlad",
      item_context: 'View: Hotfixes. rows-backend #9092 "Fix tax codes" (Linear: ROWS-9099)',
    }),
    expect.objectContaining({
      item_section: "pr", item_id: "rows-backend#9093", item_title: "rows-backend #9093: Show alerts", item_who: "Avi",
    }),
    expect.objectContaining({
      item_section: "ticket", item_id: "ROWS-9098", item_title: "ROWS-9098: Plan rollout",
      item_link: ticket.link, item_status: "In Review", item_context: 'View: Tickets with no PR yet. ROWS-9098 "Plan rollout"',
    }),
  ]));
});

it("omits Message Six across the PR views without a renderer", () => {
  const { container } = render(<PrsTab glance={glance} />);
  expect(within(container).queryByText("Message Six")).toBeNull();
  expect(screen.queryByRole("columnheader", { name: "Six" })).toBeNull();
});

it("sends from the Tier 3 composer beneath its PR row through the existing webhook fallback", async () => {
  vi.stubEnv("ACTION_BOARD_WEBHOOK_URL", "http://hook.test/six");
  const fetcher = vi.fn<typeof fetch>(async (url) => {
    if (url === "/__ab/webhook") return Response.json({ status: 204 });
    if (url === "/__ab/delivery-log") return new Response(null, { status: 204 });
    throw new TypeError("Direct fetch blocked");
  });
  vi.stubGlobal("fetch", fetcher);
  const { default: App } = await import("../src/App");
  const BoardAndPrs = withPrs(App);
  render(<BoardAndPrs />);

  const button = screen.getByRole("button", { name: "Message Six about rows-backend #9091: Audit totals" });
  fireEvent.click(button);
  const composerRow = within(button.closest("tr")!.nextElementSibling as HTMLElement);
  fireEvent.change(composerRow.getByRole("textbox"), { target: { value: "Please check the totals." } });
  fireEvent.click(composerRow.getByRole("button", { name: "Send" }));

  expect(await composerRow.findByText(/^Sent to Six/)).toBeTruthy();
  expect(composerRow.queryByRole("textbox")).toBeNull();
  const [, request] = fetcher.mock.calls.find(([url]) => url === "/__ab/webhook")!;
  expect(JSON.parse(String(request?.body))).toMatchObject({
    event: "item.message", item_section: "pr", item_id: "rows-backend#9091", text: "Please check the totals.",
  });
});
