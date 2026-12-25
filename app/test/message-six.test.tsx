// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import type { Board } from "../src/data/types";
import type { Hold } from "../src/holds";

const hook = "http://hook.test/six";
const pr = "https://github.com/ROWSHR/rows-backend/pull/1764";
const hold: Hold = {
  id: 731,
  repo: "rows-backend",
  pr_or_ticket: pr,
  plain_name: "Payroll cutoff",
  scope: "reruns_only",
  set_by: "six",
  ethan_quote: "Pause until I review the cutoff.",
  ethan_quote_at: "2026-11-25T21:30:00Z",
  set_at: "2026-11-25T21:31:00Z",
  expires_or_condition: "After Ethan reviews",
  status: "active",
  lifted_by: null,
  lifted_at: null,
  lift_quote: null,
  lift_source: null,
};

vi.mock("../src/data/board", () => ({
  board: {
    updated_at: "2026-11-10T09:00:00.000Z",
    decisions: [{
      id: "one",
      card_ref: null,
      question: "Merge the change?",
      what_happens_after: "Six follows up.",
      options: [{ id: "yes", label: "Yes" }],
      created_at: "2026-11-10T09:00:00.000Z",
    }],
    glance: { waiting: [], tickets: [] },
  } satisfies Board,
}));

afterEach(() => {
  cleanup();
  window.localStorage.clear();
  window.history.replaceState(null, "", "/");
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

it.each([
  { id: 731, itemId: "731", via: "direct" },
  { id: "0731", itemId: "0731", via: "fallback" },
])("sends Message Six only from the hold via $via", async ({ id, itemId, via }) => {
  vi.stubEnv("ACTION_BOARD_WEBHOOK_URL", hook);
  const fetcher = vi.fn<typeof fetch>(async (url) => {
    if (url === "/__ab/holds") return Response.json({ holds: [{ ...hold, id }] });
    if (url === hook && via === "fallback") throw new TypeError("Direct fetch blocked");
    if (url === "/__ab/webhook") return Response.json({ status: 204 });
    if (url === hook || url === "/__ab/delivery-log") return new Response(null, { status: 204 });
    throw new Error("Unexpected request");
  });
  vi.stubGlobal("fetch", fetcher);
  const { default: Tabs } = await import("../src/Tabs");
  render(<Tabs />);

  const decision = screen.getByRole("article", { name: "Merge the change?" });
  expect(within(decision).queryByRole("button", { name: /Message Six/i })).toBeNull();

  fireEvent.click(screen.getByRole("tab", { name: /^Holds/ }));
  const title = `${pr} · Payroll cutoff`;
  const card = within((await screen.findByRole("heading", { name: title })).closest("article")!);
  fireEvent.click(card.getByRole("button", { name: `Message Six about ${title}` }));
  const input = card.getByRole("textbox", { name: `Message to Six about ${title}` });
  const send = card.getByRole<HTMLButtonElement>("button", { name: "Send" });
  expect(send.disabled).toBe(true);
  fireEvent.change(input, { target: { value: ".hold-card" } });
  expect(send.disabled).toBe(true);
  fireEvent.keyDown(input, { key: "Enter" });
  expect(fetcher.mock.calls.filter(([url]) => url === hook)).toHaveLength(0);
  fireEvent.change(input, { target: { value: "  Please keep this on hold.  " } });
  fireEvent.keyDown(input, { key: "Enter" });

  expect(await card.findByText(/^Sent to Six/)).toBeTruthy();
  expect(card.queryByRole("textbox")).toBeNull();
  const posts = fetcher.mock.calls.filter(([url]) => url === hook || url === "/__ab/webhook");
  expect(posts.map(([url]) => url)).toEqual(via === "direct" ? [hook] : [hook, "/__ab/webhook"]);
  const request = posts[posts.length - 1][1];
  expect(request?.method).toBe("POST");
  const payload = JSON.parse(String(request?.body));
  expect(payload).toEqual({
    event: "item.message",
    message_id: expect.any(String),
    item_id: itemId,
    item_section: "hold",
    item_title: title,
    item_who: "six",
    item_status: "CI reruns only",
    item_link: pr,
    item_context: 'Ethan, Nov 25, 4:30 PM ET: "Pause until I review the cutoff." · Blocks: CI reruns only · After Ethan reviews',
    text: "Please keep this on hold.",
    sent_at: expect.any(String),
  });
  const logs = fetcher.mock.calls.filter(([url]) => url === "/__ab/delivery-log");
  expect(logs.map(([, init]) => JSON.parse(String(init?.body)))).toEqual([{
    event: "item.message",
    message_id: payload.message_id,
    item_id: itemId,
    item_section: "hold",
    http: 204,
    via,
    attempt: 1,
    status: "delivered",
    at: expect.any(String),
  }]);
});
