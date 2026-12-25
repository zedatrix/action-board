// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { StrictMode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { HoldsTab, useHolds } from "../src/HoldsTab";
import { MessageSix } from "../src/MessageSix";
import { etLabel, refLabel, scopeText, type Hold } from "../src/holds";

const hold: Hold = {
  id: 7,
  repo: "rows-backend",
  pr_or_ticket: "1764",
  plain_name: "Payroll cutoff",
  scope: "all_work",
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

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("hold labels", () => {
  it.each([
    ["all_work", "All work paused (no pushes, sessions, reviews or merges)"],
    ["reruns_only", "CI reruns only"],
    ["undraft_only", "No undraft, ready label or reviewer requests"],
    ["do_not_touch", "Do not touch at all"],
    ["no_merge", "No merge or deploy (Ethan merges)"],
  ] as const)("explains %s", (scope, label) => {
    expect(scopeText(scope)).toBe(label);
  });

  it("labels backend and frontend PRs, tickets and slugs", () => {
    expect(refLabel(hold)).toBe("BE #1764");
    expect(refLabel({ repo: "rows-frontend", pr_or_ticket: "1799" })).toBe("FE #1799");
    expect(refLabel({ repo: "linear", pr_or_ticket: "ROWS-5514" })).toBe("ROWS-5514");
    expect(refLabel({ repo: "", pr_or_ticket: "payroll-cutoff" })).toBe("payroll-cutoff");
  });

  it("uses the Eastern date even when UTC has crossed midnight", () => {
    expect(etLabel("2026-11-26T01:30:00Z")).toBe("Nov 25, 8:30 PM ET");
    expect(etLabel("garbage")).toBeNull();
  });
});

function renderHolds(holds: Hold[] | Response = [hold], lift = Response.json({ hold: { ...hold, status: "lifted" } })) {
  const fetcher = vi.fn<typeof fetch>(async (url) => {
    if (url !== "/__ab/holds") return lift;
    return Array.isArray(holds) ? Response.json({ holds }) : holds;
  });
  vi.stubGlobal("fetch", fetcher);
  function Panel() {
    return <HoldsTab {...useHolds(true)} renderMessage={() => null} />;
  }
  render(<StrictMode><Panel /></StrictMode>);
  return fetcher;
}

const empty = "No active holds. Agents are free on every PR.";

describe("HoldsTab", () => {
  it.each(["window focus", "the 60s poll"])("removes an externally lifted hold after %s", async (trigger) => {
    vi.useFakeTimers();
    const lifted: Hold = { ...hold, id: 2, repo: "linear", pr_or_ticket: "ROWS-5514", plain_name: "Ticket hold" };
    const remaining = [{ ...hold, id: 5, pr_or_ticket: "1799" }, hold];
    const fetcher = renderHolds(remaining);
    fetcher.mockResolvedValueOnce(Response.json({ holds: [lifted, ...remaining] }));

    await act(() => vi.advanceTimersByTimeAsync(0));
    expect(screen.getByRole("heading", { name: "3 active holds" })).toBeTruthy();
    expect(screen.getByRole("heading", { name: /ROWS-5514/ })).toBeTruthy();
    expect(fetcher).toHaveBeenCalledWith("/__ab/holds", expect.objectContaining({ cache: "no-store" }));

    if (trigger === "window focus") {
      await act(async () => { fireEvent.focus(window); });
    } else {
      await act(() => vi.advanceTimersByTimeAsync(60_000));
    }

    expect(fetcher).toHaveBeenCalledTimes(2);
    expect(screen.queryByRole("heading", { name: /ROWS-5514/ })).toBeNull();
    expect(screen.getByRole("heading", { name: "2 active holds" })).toBeTruthy();
    expect(screen.getByRole("heading", { name: /BE #1799/ })).toBeTruthy();
    expect(screen.getByRole("heading", { name: /BE #1764/ })).toBeTruthy();
  });

  it("refetches after a request that never settles times out", async () => {
    vi.useFakeTimers();
    const fetcher = renderHolds();
    fetcher.mockImplementationOnce(() => new Promise<Response>(() => {}));

    await act(() => vi.advanceTimersByTimeAsync(0));
    const signal = fetcher.mock.calls[0]?.[1]?.signal;
    expect(signal?.aborted).toBe(false);
    await act(() => vi.advanceTimersByTimeAsync(15_000));
    expect(signal?.aborted).toBe(true);

    await act(async () => { fireEvent.focus(window); });
    expect(fetcher).toHaveBeenCalledTimes(2);
    expect(screen.getByRole("heading", { name: "1 active holds" })).toBeTruthy();
  });

  it("puts hold cards in the grid and pairs Lift with Message Six", () => {
    render(<HoldsTab holds={[hold]} error="" lift={vi.fn()} renderMessage={(item) => (
      <MessageSix
        itemKey={item.item_id}
        title={item.item_title}
        draft={undefined}
        latest={undefined}
        webhookConfigured={false}
        onOpen={vi.fn()}
        onText={vi.fn()}
        onClose={vi.fn()}
        onSend={vi.fn()}
      />
    )} />);

    const card = screen.getByRole("article");
    const lift = screen.getByRole("button", { name: "Lift" });
    const message = screen.getByRole("button", { name: "Message Six about BE #1764 · Payroll cutoff" });
    expect(card.parentElement?.classList.contains("holds-grid")).toBe(true);
    expect(lift.parentElement?.classList.contains("hold-actions")).toBe(true);
    expect(message.parentElement).toBe(lift.parentElement);
  });

  it("renders the hold and removes it after a confirmed lift", async () => {
    const fetcher = renderHolds();
    expect(await screen.findByRole("heading", { name: "1 active holds" })).toBeTruthy();
    expect(screen.getByRole("heading", { name: "BE #1764 · Payroll cutoff" })).toBeTruthy();
    expect(screen.getByText("Blocks: All work paused (no pushes, sessions, reviews or merges)")).toBeTruthy();
    expect(screen.getByText(hold.ethan_quote).closest("blockquote")).toBeTruthy();
    expect(screen.getByText("Ethan, Nov 25, 4:30 PM ET")).toBeTruthy();
    expect(screen.getByText("Set by six")).toBeTruthy();
    expect(screen.getByText(hold.expires_or_condition)).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Lift" }));
    expect(screen.getByText("Lift this hold? Agents can start work on it right away.")).toBeTruthy();
    expect(fetcher).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole("button", { name: "Yes, lift it" }));
    expect(await screen.findByText(empty)).toBeTruthy();
    expect(fetcher).toHaveBeenCalledWith("/__ab/holds/7/lift", { method: "POST" });
    expect(screen.queryByRole("article")).toBeNull();
  });

  it("cancels without sending a lift", async () => {
    const fetcher = renderHolds();
    fireEvent.click(await screen.findByRole("button", { name: "Lift" }));
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("button", { name: "Yes, lift it" })).toBeNull();
    expect(screen.getByRole("heading", { name: /Payroll cutoff/ })).toBeTruthy();
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it("shows the lift error on the card", async () => {
    renderHolds([hold], Response.json({ error: "Hold already lifted" }, { status: 409 }));
    fireEvent.click(await screen.findByRole("button", { name: "Lift" }));
    fireEvent.click(screen.getByRole("button", { name: "Yes, lift it" }));
    expect((await screen.findByRole("alert")).textContent).toBe("Hold already lifted");
    expect(screen.getByRole("heading", { name: /Payroll cutoff/ })).toBeTruthy();
  });

  it("shows the empty state", async () => {
    renderHolds([]);
    expect(await screen.findByText(empty)).toBeTruthy();
    expect(screen.getByRole("heading", { name: "0 active holds" })).toBeTruthy();
  });

  it("shows a load error", async () => {
    renderHolds(Response.json({ error: "API unavailable" }, { status: 502 }));
    expect((await screen.findByRole("alert")).textContent).toBe("Could not load holds: API unavailable");
  });
});
