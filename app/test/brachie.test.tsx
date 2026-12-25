// @vitest-environment jsdom
import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { fetchTrackedPrs, trackedRefs, type Gh } from "../server/feed";
import { autoCopyOf, brachieTracked, fixOn, PROD, type BrachiePr } from "../src/brachie";
import { BrachieTab } from "../src/BrachieTab";
import { brachieHotfixes } from "../src/data/brachie-hotfixes";
import type { PrFeed, TrackedPr, TrackedTicket } from "../src/feedTypes";
import type { BoardItem } from "../src/messages";
import { LINEAR_ISSUE } from "../src/testable";
import { feedPr } from "./feed-pr";

const feed = vi.hoisted(() => ({ current: {} as Partial<PrFeed> }));
vi.mock("../src/PrFeedContext", () => ({ useSharedPrFeed: () => ({ feed: feed.current }) }));

// The tests read whatever the locked list names, so they pass with the live list or any other. Fake PR numbers start
// at 90001 so they never collide with a listed one.
const { intro, source, sourceLabel, release, prs, tickets } = brachieHotfixes;
const gh = (repo: string, number: number) => `https://github.com/ROWSHR/${repo}/pull/${number}`;
const pr = (repo: string, number: number, state: TrackedPr["state"], base: string, on: string[] = [], extra: Partial<TrackedPr> = {}): TrackedPr =>
  ({ link: gh(repo, number), repo, number, title: `PR ${number}`, state, draft: false, base, review_decision: null, on, ...extra });
const liveTicket: TrackedTicket = {
  id: tickets[0].id, url: `${LINEAR_ISSUE}${tickets[0].id}/example-title`, title: "Example title",
  status: "Todo", status_type: "unstarted", assignee: "Example Person", priority: "High", blocked_by: ["ROWS-9998"], prs: [],
};
// A fix is its original PR and every listed copy of it.
const fixKey = (p: Pick<BrachiePr, "repo" | "number" | "copy_of">) => `${p.repo}#${p.copy_of ?? p.number}`;
const sameFix = (p: BrachiePr) => prs.filter((q) => fixKey(q) === fixKey(p));

const fakeRenderMessage = () => vi.fn((item: BoardItem) => (
  <button type="button" aria-label={`Message Six about ${item.item_title}`}>Message Six</button>
));
const prRow = (repo: string, number: number) => document.querySelector<HTMLElement>(`[data-brachie-pr="${repo}#${number}"]`)!;
const ticketRow = (id: string) => document.querySelector<HTMLElement>(`[data-brachie-ticket="${id}"]`)!;
const cells = (row: HTMLElement) => within(row).getAllByRole("cell").map((cell) => cell.textContent);
const heading = (items: number) => screen.getByRole("heading", { name: `${brachieHotfixes.title} ${items} items Temporary Locked` });

beforeEach(() => {
  feed.current = { fetched_at: "2026-12-25T19:50:00.000Z", tracked_prs: [], tracked_tickets: [liveTicket] };
});
afterEach(cleanup);

it("renders every listed PR and ticket in file order with its client, link and Message Six", () => {
  const renderMessage = fakeRenderMessage();
  render(<BrachieTab renderMessage={renderMessage} />);
  expect(heading(prs.length + tickets.length)).toBeTruthy();
  const sourceLink = screen.getByRole("link", { name: sourceLabel });
  expect(sourceLink.getAttribute("href")).toBe(source);
  expect(sourceLink.parentElement!.textContent!.startsWith(`${intro}${sourceLabel}. Locked: `)).toBe(true);

  const prRows = [...document.querySelectorAll<HTMLElement>("[data-brachie-pr]")];
  expect(prRows.map((row) => row.dataset.brachiePr)).toEqual(prs.map(({ repo, number }) => `${repo}#${number}`));
  for (const { repo, number, client, purpose } of prs) {
    const row = prRow(repo, number);
    const link = within(row).getAllByRole("link")[0];
    expect(link.getAttribute("href")).toBe(gh(repo, number));
    expect(link.textContent).toBe(`${purpose} #${number}`);
    expect(cells(row)[0]).toBe(client);
    within(row).getByRole("button", { name: `Message Six about ${repo} #${number}: ${purpose} #${number}` });
  }

  const ticketRows = [...document.querySelectorAll<HTMLElement>("[data-brachie-ticket]")];
  expect(ticketRows.map((row) => row.dataset.brachieTicket)).toEqual(tickets.map((t) => t.id));
  for (const t of tickets) {
    const row = ticketRow(t.id);
    const link = within(row).getAllByRole("link")[0];
    expect(link.getAttribute("href")).toBe(t.id === liveTicket.id ? liveTicket.url : LINEAR_ISSUE + t.id);
    expect(cells(row)[0]).toBe(t.client);
    within(row).getByRole("button", { name: `Message Six about ${t.id}: ${t.purpose}` });
  }

  const sent = [...new Map(renderMessage.mock.calls.map(([item]) => [item.item_id, item])).values()];
  expect(sent.map((item) => [item.item_section, item.item_id])).toEqual([
    ...prs.map(({ repo, number }) => ["pr", `${repo}#${number}`]),
    ...tickets.map((t) => ["ticket", t.id]),
  ]);
});

it("shows where each fix stands from live data, with copies counting for the whole fix", () => {
  render(<BrachieTab />);
  // [client, state, Dev, release, Prod]
  for (const p of prs) expect(cells(prRow(p.repo, p.number))).toEqual([p.client, "No live data", "—", "—", "—"]);
  // [client, status, assignee, priority, blocked by, PRs]
  expect(cells(ticketRow(liveTicket.id))).toEqual([tickets[0].client, "Todo", "Example Person", "High", "ROWS-9998", "—"]);
  for (const t of tickets.slice(1)) expect(cells(ticketRow(t.id))).toEqual([t.client, "No live data", "—", "—", "—", "—"]);
  cleanup();

  // The first listed copy's fix: its original merged into dev and the copy into the release. Then, by position among
  // the other fixes: a draft, an approved PR, one merged to prod, and the rest with no live row.
  const copy = prs.find((p) => p.copy_of);
  const others = prs.filter((p, i) => prs.findIndex((q) => fixKey(q) === fixKey(p)) === i && (!copy || fixKey(p) !== fixKey(copy)));
  const [draft, approved, merged] = others;
  feed.current.tracked_prs = [
    ...(copy ? [pr(copy.repo, copy.copy_of!, "MERGED", "dev", ["dev"]), pr(copy.repo, copy.number, "MERGED", release, [release])] : []),
    ...(draft ? [pr(draft.repo, draft.number, "OPEN", "dev", [], { draft: true })] : []),
    ...(approved ? [pr(approved.repo, approved.number, "OPEN", "dev", [], { review_decision: "APPROVED" })] : []),
    ...(merged ? [pr(merged.repo, merged.number, "MERGED", PROD[merged.repo], [PROD[merged.repo]])] : []),
  ];
  render(<BrachieTab />);
  for (const p of copy ? sameFix(copy) : []) expect(cells(prRow(p.repo, p.number)).slice(2)).toEqual(["Yes", "Yes", "Not yet"]);
  if (copy) expect(cells(prRow(copy.repo, copy.number))[1]).toBe(`Merged into ${release}`);
  if (draft) expect(cells(prRow(draft.repo, draft.number))).toEqual([draft.client, "Draft into dev", "Not yet", "Not yet", "Not yet"]);
  if (approved) {
    expect(cells(prRow(approved.repo, approved.number))).toEqual([approved.client, "Open into dev, approved", "Not yet", "Not yet", "Not yet"]);
  }
  if (merged) {
    expect(cells(prRow(merged.repo, merged.number))).toEqual([merged.client, `Merged into ${PROD[merged.repo]}`, "Not yet", "Not yet", "Yes"]);
  }
  for (const p of others.slice(3).flatMap(sameFix)) expect(cells(prRow(p.repo, p.number))).toEqual([p.client, "No live data", "—", "—", "—"]);
  expect(screen.getByRole("progressbar", { name: `${brachieHotfixes.title} on prod or done` }).getAttribute("aria-valuenow"))
    .toBe(String(merged ? sameFix(merged).length : 0));

  // The copy rule itself, on a copy derived from the first listed PR when the list has none.
  const c = copy ?? { ...prs[0], number: 90001, copy_of: prs[0].number };
  const data = copy ? brachieHotfixes : { ...brachieHotfixes, prs: [...prs, c] };
  const live = [pr(c.repo, c.copy_of!, "MERGED", "dev", ["dev"]), pr(c.repo, c.number, "MERGED", release, [release])];
  expect(fixOn({ repo: c.repo, number: c.copy_of! }, live, data)).toEqual(new Set(["dev", release]));
  expect(fixOn(c, live, data)).toEqual(new Set(["dev", release]));
});

it("tags payroll tracking tickets and shows each listed PR's note", () => {
  render(<BrachieTab />);
  for (const t of tickets) {
    expect(within(ticketRow(t.id)).queryByText("Payroll tracking")?.className).toBe(t.payroll_tracking ? "chip" : undefined);
  }
  expect(document.querySelectorAll(".chip")).toHaveLength(2 + tickets.filter((t) => t.payroll_tracking).length);
  for (const p of prs) if (p.note) expect(prRow(p.repo, p.number).textContent).toContain(p.note);
});

it("a new hotfix-labeled PR on a tracked hotfix ticket joins the project through the feed; an unrelated, unlabeled or payroll tracking one does not", async () => {
  const repo = prs[0].repo;
  // The first listed ticket that is not payroll tracking, else a ticket the feed attaches to the first listed PR.
  const listedTicket = tickets.find((t) => !t.payroll_tracking);
  const ticket = listedTicket?.id ?? "ROWS-90100";
  const tracking = tickets.find((t) => t.payroll_tracking);
  const hot = { hotfix_label: true };
  const at = (n: number, extra: Parameters<typeof feedPr>[1] = {}) => feedPr(n, { repo, link: gh(repo, n), ...extra });
  const title = `${ticket}: Example hotfix`;
  const g = {
    prs: [
      at(90001, { ...hot, title, base: release }),
      at(90002, { ...hot, title: "ROWS-9999: Unrelated fix" }),
      at(90003, { title: `${ticket}: Follow-up` }),
      ...(tracking ? [at(90004, { ...hot, title: `${tracking.id}: Payroll import names` })] : []),
    ],
    hotfix_tickets: listedTicket ? [] : [{ id: ticket, url: "", title: "Attached", status: "In Progress", completed: false,
      prs: [{ link: gh(repo, prs[0].number), repo, number: prs[0].number, title: "Listed", base: "dev", state: "OPEN" as const }] }],
  };
  const github: Gh = async (args) => JSON.stringify({ data: Object.fromEntries(
    [...args[3].matchAll(/(p\d+): repository\(owner: "ROWSHR", name: "([^"]+)"\) \{ pullRequest\(number: (\d+)\)/g)].map(([, alias, repo, number]) =>
      [alias, { pullRequest: { number: Number(number), url: gh(repo, Number(number)), title: Number(number) === 90001 ? title : `PR ${number}`,
        state: "OPEN", isDraft: false, baseRefName: Number(number) === 90001 ? release : "dev", repository: { name: repo } } }])) });
  feed.current = { tracked_prs: await fetchTrackedPrs(github, trackedRefs(brachieTracked(), g)) };
  const renderMessage = fakeRenderMessage();
  render(<BrachieTab renderMessage={renderMessage} />);

  const row = prRow(repo, 90001);
  const link = within(row).getAllByRole("link")[0];
  expect(link.textContent).toBe("Example hotfix #90001");
  expect(link.getAttribute("href")).toBe(gh(repo, 90001));
  expect(row.textContent).toContain(`Auto: hotfix label, ${ticket}`);
  expect(cells(row)).toEqual([listedTicket?.client ?? prs[0].client, `Open into ${release}`, "Not yet", "Not yet", "Not yet"]);
  within(row).getByRole("button", { name: `Message Six about ${repo} #90001: Example hotfix #90001` });
  expect(prRow(repo, 90002)).toBeNull();
  expect(prRow(repo, 90003)).toBeNull();
  expect(prRow(repo, 90004)).toBeNull();
  expect(heading(prs.length + tickets.length + 1)).toBeTruthy();
});

it("an auto PR into the release or prod counts for the one listed fix on its ticket; into dev, or ambiguous, it stands alone", () => {
  // A listed PR whose repo has another listed fix (for the ambiguous case), else the first, on the first listed ticket.
  const a = prs.find((p) => prs.some((q) => q.repo === p.repo && fixKey(q) !== fixKey(p))) ?? prs[0];
  const b = prs.find((q) => q.repo === a.repo && fixKey(q) !== fixKey(a));
  const t = tickets[0];
  const ticket = { ticket: t.id };
  const live = [
    pr(a.repo, a.number, "MERGED", "dev", ["dev"], ticket),
    pr(a.repo, 90001, "MERGED", release, [release], ticket),
    pr(a.repo, 90006, "OPEN", "dev", [], ticket),
  ];
  feed.current = { tracked_prs: live };
  render(<BrachieTab />);
  expect(cells(prRow(a.repo, a.number))).toEqual([a.client, "Merged into dev", "Yes", "Yes", "Not yet"]);
  expect(cells(prRow(a.repo, 90001))).toEqual([t.client, `Merged into ${release}`, "Yes", "Yes", "Not yet"]);
  expect(prRow(a.repo, 90001).textContent).toContain(`copy of #${a.copy_of ?? a.number}`);
  expect(cells(prRow(a.repo, 90006))).toEqual([t.client, "Open into dev", "Not yet", "Not yet", "Not yet"]);
  cleanup();

  // A second listed fix in the repo on the same ticket makes it ambiguous. With none listed, one is derived from a.
  const other: BrachiePr = b ?? { repo: a.repo, number: 90009, client: a.client, purpose: "Example fix" };
  const data = b ? brachieHotfixes : { ...brachieHotfixes, prs: [...prs, other] };
  const ambiguous = [...live, pr(a.repo, other.number, "OPEN", "dev", [], ticket)];
  expect(autoCopyOf(live[1], ambiguous, data)).toBeUndefined();
  expect(fixOn(a, ambiguous, data)).toEqual(new Set(["dev"]));
  if (!b) return;
  feed.current = { tracked_prs: ambiguous };
  render(<BrachieTab />);
  expect(cells(prRow(a.repo, a.number))).toEqual([a.client, "Merged into dev", "Yes", "Not yet", "Not yet"]);
  expect(cells(prRow(a.repo, 90001))).toEqual([t.client, `Merged into ${release}`, "Not yet", "Yes", "Not yet"]);
});
