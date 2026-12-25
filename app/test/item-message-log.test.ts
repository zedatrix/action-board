import { expect, it } from "vitest";
import { deliveryLogEntry, WEBHOOK_EVENTS } from "../vite.config";

it("logs only item message identifiers and the delivery outcome", () => {
  const report = {
    event: "item.message",
    message_id: "message-1",
    item_id: "731",
    item_section: "hold",
    http: 204,
    via: "fallback",
    attempt: 1,
    status: "delivered",
    at: "2026-12-07T21:03:00.000Z",
  };
  expect(WEBHOOK_EVENTS.has(report.event)).toBe(true);
  expect(deliveryLogEntry({
    ...report,
    item_title: "Payroll cutoff",
    item_who: "six",
    item_status: "CI reruns only",
    item_link: "https://example.com/pull/1764",
    item_context: 'Ethan: "Keep this paused." · Blocks: CI reruns only',
    text: "Please keep this on hold.",
    sent_at: report.at,
  })).toEqual(report);
});
