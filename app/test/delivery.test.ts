import { afterEach, describe, expect, it, vi } from "vitest";
import type { Board, Decision } from "../src/data/types";
import {
  buildPayload,
  createDelivery,
  DELIVERY_LOG_PATH,
  deliveryMarker,
  loadAnswers,
  STORAGE_KEY,
  type AnswerReport,
  type AppAnswers,
  type DeliveryDeps,
  type DeliveryReport,
  type KeyValueStorage,
} from "../src/delivery";
import { startReceiver } from "./receiver";

const AUTH = "Bearer s3cr3t  with=two spaces";
const NOW = new Date("2026-11-10T12:34:56.789Z");

const decision: Decision = {
  id: "merge-1461",
  card_ref: "ROWS-4382",
  question: "Merge now or wait?",
  what_happens_after: "Six merges it.",
  options: [
    { id: "merge", label: "Merge now" },
    { id: "wait", label: "Wait for Cally" },
  ],
  created_at: "2026-11-10T09:00:00.000Z",
};
const multi: Decision = {
  id: "notify-1550",
  card_ref: null,
  question: "Who should look?",
  what_happens_after: "Six pings them.",
  options: [
    { id: "cally", label: "Cally" },
    { id: "avi", label: "Avi" },
    { id: "allen", label: "Allen" },
  ],
  multiSelect: true,
  created_at: "2026-11-10T09:00:00.000Z",
};
const boardWith =(...decisions: Decision[]): Board => ({
  updated_at: "2026-11-10T09:00:00.000Z",
  decisions,
  glance: { waiting: [], tickets: [] },
});

const reraised = {
  ...decision,
  id: "be1737-hold-breach-nov27",
  question: "What should we do with the hold?",
  updated_at: "2026-11-27T19:11:47Z",
};
const previousAnswer = buildPayload(reraised, { custom: "please restate it more simply" }, new Date("2026-11-27T19:11:26Z"));

function memoryStorage(): KeyValueStorage & { data: Map<string, string> } {
  const data = new Map<string, string>();
  return { data, getItem: (k) => data.get(k) ?? null, setItem: (k, v) => void data.set(k, v) };
}

describe("re-raised decisions", () => {
  it("drops the delivered app answer from storage without posting it again", async () => {
    const storage = memoryStorage();
    const fetch = vi.fn(async () => new Response(null, { status: 200 }));
    const delivery = createDelivery({ storage, fetch, webhookUrl: "/hook", fallbackUrl: "/proxy", sleep: async () => {}, report: () => {} });
    await delivery.answer(previousAnswer);
    expect(loadAnswers(storage)[reraised.id].status).toBe("delivered");
    await delivery.deliverPending(boardWith(reraised));
    expect(loadAnswers(storage)).toEqual({});
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it("does not apply a response for an old version to the replacement answer", async () => {
    const storage = memoryStorage();
    const replies: ((response: Response) => void)[] = [];
    const fetch = vi.fn(() => new Promise<Response>((resolve) => replies.push(resolve)));
    const delivery = createDelivery({
      storage, fetch, webhookUrl: "/hook", fallbackUrl: "/proxy", sleep: async () => {}, report: () => {}, delaysMs: [0],
    });
    const old = delivery.answer(previousAnswer);
    await delivery.deliverPending(boardWith(reraised));
    expect(loadAnswers(storage)).toEqual({});
    const payload = buildPayload(reraised, "merge", new Date("2026-11-27T19:12:00Z"));
    const replacement = delivery.answer(payload);
    replies[0](new Response(null, { status: 200 }));
    await old;
    expect(loadAnswers(storage)[reraised.id]).toMatchObject({ payload, status: "pending", attempts: 0 });
    replies[1](new Response(null, { status: 200 }));
    await replacement;
    expect(loadAnswers(storage)[reraised.id]).toMatchObject({ payload, status: "delivered", attempts: 1 });
    expect(fetch).toHaveBeenCalledTimes(2);
  });
});

const receivers: { close: () => Promise<void> }[] = [];
afterEach(async () => {
  await Promise.all(receivers.splice(0).map((r) => r.close()));
});

async function setup(statuses: number[], overrides: Partial<DeliveryDeps> = {}) {
  const receiver = await startReceiver(statuses);
  receivers.push(receiver);
  const storage = memoryStorage();
  const sleeps: number[] = [];
  const changes: AppAnswers[] = [];
  const reports: DeliveryReport[] = [];
  const delivery = createDelivery({
    fetch,
    sleep: async (ms) => void sleeps.push(ms),
    storage,
    webhookUrl: receiver.url,
    webhookAuth: AUTH,
    fallbackUrl: "http://127.0.0.1:1/unused",
    now: () => NOW,
    onChange: (a) => void changes.push(a),
    report: (r) => void reports.push(r),
    ...overrides,
  });
  return { receiver, storage, sleeps, changes, reports, delivery };
}

describe("buildPayload", () => {
  it("builds exactly the documented payload", () => {
    expect(buildPayload(decision, "wait", NOW)).toStrictEqual({
      event: "decision.answered",
      decision_id: "merge-1461",
      card_ref: "ROWS-4382",
      question: "Merge now or wait?",
      answer: "wait",
      answer_label: "Wait for Cally",
      answered_by: "app",
      answered_at: "2026-11-10T12:34:56.789Z",
    });
  });

  it("rejects an unknown option", () => {
    expect(() => buildPayload(decision, "nope", NOW)).toThrow();
  });

  it("builds a multi-select payload: ids and labels as arrays in option order", () => {
    expect(JSON.stringify(buildPayload(multi, ["allen", "cally"], NOW))).toBe(
      '{"event":"decision.answered","decision_id":"notify-1550","card_ref":null,"question":"Who should look?",' +
        '"answer":["cally","allen"],"answer_label":["Cally","Allen"],"answered_by":"app","answered_at":"2026-11-10T12:34:56.789Z"}',
    );
  });

  it("builds a custom payload with the trimmed text in answer_label and custom_text", () => {
    expect(JSON.stringify(buildPayload(decision, { custom: "  Wait until Monday  " }, NOW))).toBe(
      '{"event":"decision.answered","decision_id":"merge-1461","card_ref":"ROWS-4382","question":"Merge now or wait?",' +
        '"answer":"custom","answer_label":"Wait until Monday","answered_by":"app","answered_at":"2026-11-10T12:34:56.789Z",' +
        '"custom_text":"Wait until Monday"}',
    );
  });

  it("accepts trimmed custom text when allowCustom is false", () => {
    expect(buildPayload({ ...decision, allowCustom: false }, { custom: "  x  " }, NOW)).toMatchObject({
      answer: "custom",
      answer_label: "x",
      custom_text: "x",
    });
  });

  it("rejects blank custom text and the wrong shape for the decision", () => {
    expect(() => buildPayload(decision, { custom: "   " }, NOW)).toThrow(/blank/);
    expect(() => buildPayload(decision, ["merge", "wait"], NOW)).toThrow(/single-select/);
    expect(() => buildPayload(multi, "cally", NOW)).toThrow(/multi-select/);
    expect(() => buildPayload(multi, [], NOW)).toThrow(/at least one/);
    expect(() => buildPayload(multi, ["cally", "nope"], NOW)).toThrow(/Unknown option/);
  });
});

describe("delivery against a real local receiver", () => {
  it("posts the exact payload with the Authorization header verbatim, and records delivered", async () => {
    const { receiver, storage, changes, delivery } = await setup([200]);
    const payload = buildPayload(decision, "merge", NOW);
    const pending = delivery.answer(payload);
    // Stored and reported as pending before any network round trip.
    expect(changes[0][decision.id].status).toBe("pending");
    await pending;

    expect(receiver.received).toHaveLength(1);
    const req = receiver.received[0];
    expect(req.method).toBe("POST");
    expect(req.headers.authorization).toBe(AUTH);
    expect(req.headers["content-type"]).toBe("application/json");
    expect(JSON.parse(req.body)).toStrictEqual(payload);
    expect(Object.keys(JSON.parse(req.body))).toEqual([
      "event", "decision_id", "card_ref", "question", "answer", "answer_label", "answered_by", "answered_at",
    ]);

    const rec = loadAnswers(storage)[decision.id];
    expect(rec).toMatchObject({ status: "delivered", attempts: 1, last_http: 200, last_at: NOW.toISOString() });
    expect(JSON.parse(storage.data.get(STORAGE_KEY)!)[decision.id].payload).toStrictEqual(payload);
  });

  it("posts multi and custom payloads exactly, with the Authorization header verbatim", async () => {
    const { receiver, storage, delivery } = await setup([200]);
    const multiPayload = buildPayload(multi, ["allen", "cally"], NOW);
    const customPayload = buildPayload(decision, { custom: "Wait until Monday" }, NOW);
    await delivery.answer(multiPayload);
    await delivery.answer(customPayload);

    expect(receiver.received).toHaveLength(2);
    for (const req of receiver.received) {
      expect(req.headers.authorization).toBe(AUTH);
      expect(req.headers["content-type"]).toBe("application/json");
    }
    expect(receiver.received[0].body).toBe(
      '{"event":"decision.answered","decision_id":"notify-1550","card_ref":null,"question":"Who should look?",' +
        '"answer":["cally","allen"],"answer_label":["Cally","Allen"],"answered_by":"app","answered_at":"2026-11-10T12:34:56.789Z"}',
    );
    expect(receiver.received[1].body).toBe(
      '{"event":"decision.answered","decision_id":"merge-1461","card_ref":"ROWS-4382","question":"Merge now or wait?",' +
        '"answer":"custom","answer_label":"Wait until Monday","answered_by":"app","answered_at":"2026-11-10T12:34:56.789Z",' +
        '"custom_text":"Wait until Monday"}',
    );
    const answers = loadAnswers(storage);
    expect(answers[multi.id]).toMatchObject({ status: "delivered", payload: multiPayload });
    expect(answers[decision.id]).toMatchObject({ status: "delivered", payload: customPayload });
  });

  it("drops a local answer of another shape once the file answers (file wins)", async () => {
    const { receiver, storage, delivery } = await setup([500]);
    await delivery.answer(buildPayload(multi, ["cally"], NOW));
    expect(loadAnswers(storage)[multi.id].status).toBe("failed");
    const sent = receiver.received.length;
    const answered = {
      ...multi,
      answer: { answer: "custom" as const, answer_label: "Nobody", custom_text: "Nobody", answered_by: "chat" as const, answered_at: NOW.toISOString() },
    };
    await delivery.deliverPending(boardWith(answered));
    expect(receiver.received.length).toBe(sent);
    expect(loadAnswers(storage)).toEqual({});
  });

  it("sends no Authorization header when auth is unset", async () => {
    const { receiver, delivery } = await setup([204], { webhookAuth: undefined });
    await delivery.answer(buildPayload(decision, "merge", NOW));
    expect(receiver.received[0].headers.authorization).toBeUndefined();
  });

  it("retries 500, 500, 200 and is delivered after 3 attempts", async () => {
    const { receiver, storage, sleeps, delivery } = await setup([500, 500, 200]);
    await delivery.answer(buildPayload(decision, "merge", NOW));
    expect(receiver.received).toHaveLength(3);
    expect(sleeps).toEqual([500, 1500]);
    expect(loadAnswers(storage)[decision.id]).toMatchObject({ status: "delivered", attempts: 3, last_http: 200 });
  });

  it("marks failed after a full cycle of errors, then delivers on a later cycle", async () => {
    const { receiver, storage, delivery } = await setup([503, 503, 503, 200]);
    await delivery.answer(buildPayload(decision, "merge", NOW));
    expect(receiver.received).toHaveLength(3);
    let answers = loadAnswers(storage);
    expect(answers[decision.id]).toMatchObject({ status: "failed", attempts: 3, last_http: 503 });
    expect(deliveryMarker(answers, true)).toBe("1 answer not delivered");

    await delivery.deliverPending(boardWith(decision));
    answers = loadAnswers(storage);
    expect(answers[decision.id]).toMatchObject({ status: "delivered", attempts: 4, last_http: 200 });
    expect(deliveryMarker(answers, true)).toBeNull();
  });

  it("with no webhook URL stays pending and sends nothing", async () => {
    const { receiver, storage, delivery } = await setup([200], { webhookUrl: undefined });
    await delivery.answer(buildPayload(decision, "merge", NOW));
    await delivery.deliverPending(boardWith(decision));
    expect(receiver.received).toHaveLength(0);
    const answers = loadAnswers(storage);
    expect(answers[decision.id]).toMatchObject({ status: "pending", attempts: 0, last_http: null });
    expect(deliveryMarker(answers, false)).toBe("Webhook not set up (app/.env.local)");
  });

  it("never posts for decisions the file already answered (chat), and drops the local entry", async () => {
    const { receiver, storage } = await setup([200]);
    // A local app answer that never went out, for a decision Six has since marked answered in chat.
    const payload = buildPayload(decision, "wait", NOW);
    storage.setItem(
      STORAGE_KEY,
      JSON.stringify({ [decision.id]: { payload, status: "failed", attempts: 3, last_http: 500, last_at: NOW.toISOString() } }),
    );
    const answered = {
      ...decision,
      answer: { answer: "merge", answer_label: "Merge now", answered_by: "chat" as const, answered_at: NOW.toISOString() },
    };
    const { delivery } = await setup([200], { storage });
    await delivery.deliverPending(boardWith(answered));
    expect(receiver.received).toHaveLength(0);
    expect(loadAnswers(storage)).toEqual({});
  });

  it("falls back to the dev-server route when the direct fetch throws (CORS block)", async () => {
    const route = await startReceiver([200]);
    receivers.push(route);
    // Stand-in for the browser: the direct URL throws like a CORS failure; everything else goes over real fetch.
    const corsBlocked: typeof fetch = (input, init) =>
      String(input).includes("/hook-direct") ? Promise.reject(new TypeError("Failed to fetch")) : fetch(input, init);
    const { storage, delivery } = await setup([200], {
      fetch: corsBlocked,
      webhookUrl: "http://127.0.0.1:9/hook-direct",
      fallbackUrl: route.url,
    });
    await delivery.answer(buildPayload(decision, "merge", NOW));
    // The mock route replies "ok" (not {status}), so this counts as undelivered; check what the app sent it.
    expect(route.received.length).toBe(3);
    expect(route.received[0].headers.authorization).toBeUndefined();
    expect(JSON.parse(route.received[0].body)).toStrictEqual(buildPayload(decision, "merge", NOW));
    expect(loadAnswers(storage)[decision.id]).toMatchObject({ status: "failed", last_http: null });
  });

  it("counts the route's {status} as the receiver's status", async () => {
    const corsBlocked: typeof fetch = async (input) => {
      if (String(input).includes("/hook-direct")) throw new TypeError("Failed to fetch");
      return new Response(JSON.stringify({ status: 202 }), { status: 200 });
    };
    const { storage, delivery } = await setup([200], {
      fetch: corsBlocked,
      webhookUrl: "http://127.0.0.1:9/hook-direct",
      fallbackUrl: "/__ab/webhook",
    });
    await delivery.answer(buildPayload(decision, "merge", NOW));
    expect(loadAnswers(storage)[decision.id]).toMatchObject({ status: "delivered", attempts: 1, last_http: 202 });
  });
});

// The delivery log entry expected for one attempt on `decision`; defaults to a direct 200 on attempt 1.
function report(r: Partial<AnswerReport>): AnswerReport {
  return {
    event: "decision.answered",
    decision_id: decision.id,
    answer: "merge",
    answer_label: "Merge now",
    http: 200,
    via: "direct",
    attempt: 1,
    status: "delivered",
    at: NOW.toISOString(),
    ...r,
  };
}

describe("delivery log reports", () => {
  const noSecrets = (reports: DeliveryReport[], url: string) => {
    const text = JSON.stringify(reports);
    expect(text).not.toContain(url);
    expect(text).not.toContain("127.0.0.1");
    expect(text).not.toContain("s3cr3t");
    expect(text).not.toContain(AUTH);
    for (const r of reports) expect(Object.keys(r).sort()).toEqual(Object.keys(report({})).sort());
  };

  it("reports one direct attempt on a direct success", async () => {
    const { receiver, reports, delivery } = await setup([200]);
    await delivery.answer(buildPayload(decision, "merge", NOW));
    expect(reports).toStrictEqual([report({})]);
    noSecrets(reports, receiver.url);
  });

  it("reports via fallback with the receiver's status when the direct POST is CORS-blocked", async () => {
    const corsBlocked: typeof fetch = async (input) => {
      if (String(input).includes("/hook-direct")) throw new TypeError("Failed to fetch");
      return new Response(JSON.stringify({ status: 202 }), { status: 200 });
    };
    const url = "http://127.0.0.1:9/hook-direct";
    const { storage, reports, delivery } = await setup([200], { fetch: corsBlocked, webhookUrl: url, fallbackUrl: "/__ab/webhook" });
    await delivery.answer(buildPayload(decision, "merge", NOW));
    expect(reports).toStrictEqual([report({ via: "fallback", http: 202 })]);
    expect(loadAnswers(storage)[decision.id]).toMatchObject({ status: "delivered", attempts: 1, last_http: 202 });
    noSecrets(reports, url);
  });

  it("reports every attempt of a failing fallback cycle: retrying, retrying, failed", async () => {
    const corsBlocked: typeof fetch = async (input) => {
      if (String(input).includes("/hook-direct")) throw new TypeError("Failed to fetch");
      return new Response(JSON.stringify({ status: 500 }), { status: 200 });
    };
    const url = "http://127.0.0.1:9/hook-direct";
    const { reports, delivery } = await setup([200], { fetch: corsBlocked, webhookUrl: url, fallbackUrl: "/__ab/webhook" });
    await delivery.answer(buildPayload(decision, "merge", NOW));
    expect(reports).toStrictEqual([
      report({ via: "fallback", http: 500, attempt: 1, status: "retrying" }),
      report({ via: "fallback", http: 500, attempt: 2, status: "retrying" }),
      report({ via: "fallback", http: 500, attempt: 3, status: "failed" }),
    ]);
    noSecrets(reports, url);
  });

  it("reports each retry with its attempt number, http and status, across cycles", async () => {
    const { receiver, storage, reports, delivery } = await setup([500, 503, 500, 200]);
    await delivery.answer(buildPayload(decision, "merge", NOW));
    await delivery.deliverPending(boardWith(decision));
    expect(reports).toStrictEqual([
      report({ http: 500, attempt: 1, status: "retrying" }),
      report({ http: 503, attempt: 2, status: "retrying" }),
      report({ http: 500, attempt: 3, status: "failed" }),
      report({ http: 200, attempt: 4, status: "delivered" }),
    ]);
    expect(loadAnswers(storage)[decision.id]).toMatchObject({ status: "delivered", attempts: 4, last_http: 200 });
    noSecrets(reports, receiver.url);
  });

  it("reports nothing when no webhook URL is set", async () => {
    const { reports, delivery } = await setup([200], { webhookUrl: undefined });
    await delivery.answer(buildPayload(decision, "merge", NOW));
    expect(reports).toEqual([]);
  });

  it("a throwing or rejecting reporter never changes delivery", async () => {
    for (const bad of [
      () => {
        throw new Error("boom");
      },
      () => Promise.reject(new Error("boom")),
    ]) {
      const { receiver, storage, sleeps, delivery } = await setup([500, 200], { report: bad });
      await delivery.answer(buildPayload(decision, "merge", NOW));
      expect(receiver.received).toHaveLength(2);
      expect(sleeps).toEqual([500]);
      expect(loadAnswers(storage)[decision.id]).toMatchObject({ status: "delivered", attempts: 2, last_http: 200 });
    }
  });

  it("by default posts the report as JSON to /__ab/delivery-log through deps.fetch, without the URL or auth", async () => {
    const receiver = await startReceiver([200]);
    receivers.push(receiver);
    const logged: { url: string; init?: RequestInit }[] = [];
    const spy: typeof fetch = (input, init) => {
      if (String(input) === DELIVERY_LOG_PATH) {
        logged.push({ url: String(input), init });
        return Promise.reject(new TypeError("no dev server"));
      }
      return fetch(input, init);
    };
    const storage = memoryStorage();
    const delivery = createDelivery({
      fetch: spy,
      sleep: async () => undefined,
      storage,
      webhookUrl: receiver.url,
      webhookAuth: AUTH,
      fallbackUrl: "http://127.0.0.1:1/unused",
      now: () => NOW,
    });
    await delivery.answer(buildPayload(decision, "merge", NOW));
    expect(loadAnswers(storage)[decision.id]).toMatchObject({ status: "delivered", attempts: 1, last_http: 200 });
    expect(logged).toHaveLength(1);
    expect(logged[0].init?.method).toBe("POST");
    expect(logged[0].init?.headers).toEqual({ "Content-Type": "application/json" });
    expect(JSON.parse(String(logged[0].init?.body))).toStrictEqual(report({}));
    expect(String(logged[0].init?.body)).not.toContain(receiver.url);
    expect(String(logged[0].init?.body)).not.toContain("s3cr3t");
  });
});

describe("pending answers across a reload", () => {
  it("an answer stored while no URL was configured is delivered once a URL is configured, same storage format", async () => {
    // First page load: no webhook configured, so the answer stays pending in localStorage.
    const { receiver, storage, delivery: unconfigured } = await setup([200], { webhookUrl: undefined });
    const payload = buildPayload(decision, "wait", NOW);
    await unconfigured.answer(payload);
    const stored = JSON.parse(storage.data.get(STORAGE_KEY)!);
    expect(Object.keys(stored)).toEqual([decision.id]);
    expect(stored[decision.id]).toStrictEqual({ payload, status: "pending", attempts: 0, last_http: null, last_at: null });
    expect(receiver.received).toHaveLength(0);

    // Reload with .env.local filled in: a fresh delivery instance over the same storage flushes it on load.
    const reports: DeliveryReport[] = [];
    const configured = createDelivery({
      fetch,
      sleep: async () => undefined,
      storage,
      webhookUrl: receiver.url,
      webhookAuth: AUTH,
      fallbackUrl: "http://127.0.0.1:1/unused",
      now: () => NOW,
      report: (r) => void reports.push(r),
    });
    await configured.deliverPending(boardWith(decision));
    expect(receiver.received).toHaveLength(1);
    expect(receiver.received[0].headers.authorization).toBe(AUTH);
    expect(JSON.parse(receiver.received[0].body)).toStrictEqual(payload);
    const after = JSON.parse(storage.data.get(STORAGE_KEY)!);
    expect(Object.keys(after)).toEqual([decision.id]);
    expect(after[decision.id]).toStrictEqual({ payload, status: "delivered", attempts: 1, last_http: 200, last_at: NOW.toISOString() });
    expect(reports).toStrictEqual([report({ answer: "wait", answer_label: "Wait for Cally" })]);
  });
});

describe("deliveryMarker", () => {
  it("is quiet when everything is delivered or nothing was answered", () => {
    expect(deliveryMarker({}, true)).toBeNull();
    expect(deliveryMarker({}, false)).toBeNull();
  });

  it("counts failed answers", () => {
    const rec = (status: "failed" | "pending") => ({ payload: buildPayload(decision, "merge", NOW), status, attempts: 3, last_http: 500, last_at: null });
    expect(deliveryMarker({ a: rec("failed"), b: rec("failed"), c: rec("pending") }, true)).toBe("2 answers not delivered");
  });
});
