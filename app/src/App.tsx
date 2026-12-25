import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { board as bundledBoard } from "./data/board";
import type { Decision, Priority } from "./data/types";
import { AnsweredDecision, DecisionCard, type ClarifyState, type NotRelevantState } from "./DecisionCard";
import {
  buildClarifyPayload,
  buildNotRelevantPayload,
  buildPayload,
  choiceText,
  CLEAR_PATH,
  createDelivery,
  deliveryMarker,
  FALLBACK_PATH,
  loadAnswers,
  loadMessages,
  MESSAGES_KEY,
  STORAGE_KEY,
  type AppAnswers,
  type AppChoice,
  type MessageRecord,
} from "./delivery";
import { BrachieTab } from "./BrachieTab";
import { CrmTab } from "./CrmTab";
import { DocumentsTab } from "./DocumentsTab";
import { HoldsTab, type useHolds } from "./HoldsTab";
import { MessageSix, type Draft } from "./MessageSix";
import { buildMessagePayload, MESSAGE_SECTIONS, newMessageId, refusedMessageText, type BoardItem } from "./messages";
import { UsageTab } from "./UsageTab";
import { PayrollTab } from "./PayrollTab";
import { effectivePriority, groupByPriority, PRIORITY_LABEL, PRIORITY_PATH, sortByPriority } from "./priority";
import { PrFeedProvider } from "./PrFeedContext";
import { PrsTab } from "./PrsTab";
import { DECISION_HISTORY, decisionEntry } from "./search";
import { useSearchEntries, useSearchTarget } from "./searchContext";
import { headerDate } from "./stamp";
import { TodoList } from "./TodoList";
import { useLiveBoard } from "./useLiveBoard";
import { useNow } from "./useNow";
import { needsYou, wasReraised } from "./visibility";

const TOAST_MS = 5000;
const WEBHOOK_URL = import.meta.env.ACTION_BOARD_WEBHOOK_URL || undefined;
const WEBHOOK_AUTH = import.meta.env.ACTION_BOARD_WEBHOOK_AUTH || undefined;

type Toast = { id: number; text: string };

const sleep = (ms: number) => new Promise<void>((resolve) => window.setTimeout(resolve, ms));

// The card for "Explain this better" comparisons: a priority change is not a rewording.
const withoutPriority = ({ priority: _priority, ...rest }: Decision) => JSON.stringify(rest);

type Panels = {
  prsPanel?: HTMLElement | null;
  payrollPanel?: HTMLElement | null;
  documentsPanel?: HTMLElement | null;
  crmPanel?: HTMLElement | null;
  brachiePanel?: HTMLElement | null;
  holdsPanel?: HTMLElement | null;
  holds?: ReturnType<typeof useHolds>;
  onOpenHolds?: () => void;
  usagePanel?: HTMLElement | null;
  usageOpen?: boolean;
};

export default function App({ prsPanel, payrollPanel, documentsPanel, crmPanel, brachiePanel, holdsPanel, holds, onOpenHolds, usagePanel, usageOpen = false }: Panels) {
  const board = useLiveBoard(bundledBoard);
  // One clock for every card's stamp and the header date, ticking each minute.
  const now = useNow();
  const [answers, setAnswers] = useState<AppAnswers>(() => loadAnswers(window.localStorage));
  const [messages, setMessages] = useState(() => loadMessages(window.localStorage));
  const [drafts, setDrafts] = useState<Record<string, Draft>>({});
  const [historyOpen, setHistoryOpen] = useState(false);
  const searchTarget = useSearchTarget();
  useLayoutEffect(() => {
    if (searchTarget?.tab === "board" && searchTarget.section === DECISION_HISTORY) setHistoryOpen(true);
  }, [searchTarget]);
  const [toasts, setToasts] = useState<Toast[]>([]);
  // "Explain this better" per decision id, so it survives live updates and reorders.
  const [clarifying, setClarifying] = useState<Record<string, ClarifyState>>({});
  // Ids with a clarify POST in flight; a ref so two clicks in the same tick still send one request.
  const clarifyInFlight = useRef(new Set<string>());
  // Priority taps shown before the live board has them, by decision id; dropped once the board agrees.
  const [priorityOverride, setPriorityOverride] = useState<Record<string, Priority>>({});
  // Ids whose last priority save failed, for the card's error line.
  const [priorityFailed, setPriorityFailed] = useState<Record<string, true>>({});
  // Ids with a priority POST in flight: a ref for the same-tick guard, state so the override check reruns when one ends.
  const priorityInFlight = useRef(new Set<string>());
  const [prioritySaving, setPrioritySaving] = useState<Record<string, true>>({});
  // "Not relevant anymore" per decision id. The refs: ids with a try in flight (two taps in one tick send one
  // webhook POST), and ids whose webhook already got a 2xx (a retry then only clears).
  const [notRelevant, setNotRelevant] = useState<Record<string, NotRelevantState>>({});
  const notRelevantInFlight = useRef(new Set<string>());
  const notRelevantSent = useRef(new Set<string>());

  const delivery = useMemo(
    () =>
      createDelivery({
        fetch: window.fetch.bind(window),
        sleep,
        storage: window.localStorage,
        webhookUrl: WEBHOOK_URL,
        webhookAuth: WEBHOOK_AUTH,
        fallbackUrl: FALLBACK_PATH,
        onChange: setAnswers,
        onMessagesChange: setMessages,
      }),
    [],
  );

  // On load, after every live update of board.ts, and when the window comes back:
  // drop app answers the file has taken over, then retry pending answers and messages.
  useEffect(() => {
    const retry = () => {
      void delivery.deliverPending(board);
      void delivery.deliverPendingMessages();
    };
    const onVisible = () => {
      if (document.visibilityState === "visible") retry();
    };
    const onStorage = (e: StorageEvent) => {
      if (e.key === STORAGE_KEY) setAnswers(delivery.pruneAnswers(board));
      if (e.key === MESSAGES_KEY) setMessages(loadMessages(window.localStorage));
    };
    retry();
    window.addEventListener("focus", retry);
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("storage", onStorage);
    return () => {
      window.removeEventListener("focus", retry);
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("storage", onStorage);
    };
  }, [delivery, board]);

  useEffect(() => {
    setDrafts((current) => {
      const sent = Object.keys(current).filter((key) => {
        const id = current[key].message_id;
        return id && messages[id]?.status === "delivered";
      });
      if (!sent.length) return current;
      const next = { ...current };
      for (const key of sent) delete next[key];
      return next;
    });
  }, [messages]);

  const latestMessages = useMemo(() => {
    const latest = new Map<string, MessageRecord>();
    for (const record of Object.values(messages)) {
      const payload = record?.payload;
      if (payload?.event !== "item.message" || !MESSAGE_SECTIONS.has(payload.item_section)) continue;
      const key = `${payload.item_section}|${payload.item_id}`;
      const previous = latest.get(key);
      if (!previous || previous.payload.sent_at <= payload.sent_at) latest.set(key, record);
    }
    return latest;
  }, [messages]);

  const renderMessage = (item: BoardItem) => {
    const key = `${item.item_section}|${item.item_id}`;
    return (
      <MessageSix
        itemKey={key}
        title={item.item_title}
        draft={drafts[key]}
        latest={latestMessages.get(key)}
        webhookConfigured={Boolean(WEBHOOK_URL)}
        onOpen={() => setDrafts((current) => current[key] ? current : { ...current, [key]: { text: "" } })}
        onText={(text) => setDrafts((current) => ({ ...current, [key]: { ...current[key], text } }))}
        onClose={() => setDrafts((current) => {
          const next = { ...current };
          delete next[key];
          return next;
        })}
        onSend={(text) => {
          if (refusedMessageText(text)) return;
          const payload = buildMessagePayload(item, text, new Date(), newMessageId());
          setDrafts((current) => ({ ...current, [key]: { text: payload.text, message_id: payload.message_id } }));
          void delivery.message(payload);
        }}
      />
    );
  };

  const toast = useCallback((text: string) => {
    const id = Date.now() + Math.random();
    setToasts((t) => [...t, { id, text }]);
    window.setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), TOAST_MS);
  }, []);

  const choose = useCallback(
    (decision: Decision, pick: AppChoice) => {
      let payload;
      try {
        payload = buildPayload(decision, pick, new Date());
      } catch {
        return; // The card only offers valid picks; ignore anything else rather than record it.
      }
      toast(`Answered: ${choiceText(payload)}`);
      void delivery.answer(payload);
    },
    [delivery, toast],
  );

  const requestClarify = useCallback(
    (decision: Decision) => {
      const id = decision.id;
      if (clarifyInFlight.current.has(id) || clarifying[id]?.status === "rewording") return;
      clarifyInFlight.current.add(id);
      // The card as it was at click time; Rewording... lasts until the live board changes it (priority aside).
      const snapshot = withoutPriority(decision);
      setClarifying((cs) => ({ ...cs, [id]: { status: "sending" } }));
      void delivery.clarify(buildClarifyPayload(decision, new Date())).then(({ ok, http }) => {
        clarifyInFlight.current.delete(id);
        setClarifying((cs) => ({ ...cs, [id]: ok ? { status: "rewording", snapshot } : { status: "failed", http } }));
      });
    },
    [delivery, clarifying],
  );

  // Rewording... ends once the live board changes that decision (a re-raise), answers it or drops it.
  useEffect(() => {
    setClarifying((cs) => {
      const byId = new Map(board.decisions.map((d) => [d.id, d]));
      const done = Object.keys(cs).filter((id) => {
        const c = cs[id];
        if (c.status !== "rewording") return false;
        const d = byId.get(id);
        return !d || Boolean(d.answer) || withoutPriority(d) !== c.snapshot;
      });
      if (done.length === 0) return cs;
      const next = { ...cs };
      for (const id of done) delete next[id];
      return next;
    });
  }, [board, clarifying]);

  // Priority tap: show the new level at once (the queue re-sorts), save it through the dev server's
  // `ab priority`, and put the old level back with an error line if that fails. One save per card at a time.
  const changePriority = useCallback((decision: Decision, level: Priority) => {
    const id = decision.id;
    if (priorityInFlight.current.has(id) || effectivePriority(decision) === level) return;
    priorityInFlight.current.add(id);
    setPrioritySaving((s) => ({ ...s, [id]: true }));
    setPriorityOverride((o) => ({ ...o, [id]: level }));
    setPriorityFailed((f) => {
      if (!f[id]) return f;
      const next = { ...f };
      delete next[id];
      return next;
    });
    const without = <T,>(r: Record<string, T>) => {
      const next = { ...r };
      delete next[id];
      return next;
    };
    window
      .fetch(PRIORITY_PATH, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id, priority: level }) })
      .then((r) => r.ok)
      .catch(() => false)
      .then((ok) => {
        priorityInFlight.current.delete(id);
        setPrioritySaving(without);
        if (ok) return;
        setPriorityOverride(without);
        setPriorityFailed((f) => ({ ...f, [id]: true }));
      });
  }, []);

  // An override ends once the live board shows that level for the card (or the card is gone), after its save returned.
  useEffect(() => {
    setPriorityOverride((o) => {
      const byId = new Map(board.decisions.map((d) => [d.id, d]));
      const done = Object.keys(o).filter((id) => {
        if (prioritySaving[id]) return false;
        const d = byId.get(id);
        return !d || effectivePriority(d) === o[id];
      });
      if (done.length === 0) return o;
      const next = { ...o };
      for (const id of done) delete next[id];
      return next;
    });
  }, [board, prioritySaving]);

  // "Not relevant anymore": tell Six first (decision.not_relevant, with the usual retries and fallback), and only
  // after a 2xx clear the card through the dev server's `ab clear`. The card stays, with Clearing..., until the live
  // board drops it. A failure re-enables the control; after a sent webhook, the retry only clears.
  const markNotRelevant = useCallback(
    (decision: Decision) => {
      const id = decision.id;
      if (notRelevantInFlight.current.has(id) || notRelevant[id]?.status === "clearing") return;
      notRelevantInFlight.current.add(id);
      const sent = notRelevantSent.current.has(id);
      setNotRelevant((s) => ({ ...s, [id]: { status: "sending", sent } }));
      const tellSix = sent ? Promise.resolve(true) : delivery.notRelevant(buildNotRelevantPayload(decision, new Date())).then((r) => r.ok);
      void tellSix
        .then(async (ok): Promise<NotRelevantState> => {
          if (!ok) return { status: "failed", sent: false };
          notRelevantSent.current.add(id);
          const cleared = await window
            .fetch(CLEAR_PATH, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id }) })
            .then((r) => r.ok)
            .catch(() => false);
          return cleared ? { status: "clearing" } : { status: "failed", sent: true };
        })
        .then((next) => {
          notRelevantInFlight.current.delete(id);
          setNotRelevant((s) => ({ ...s, [id]: next }));
        });
    },
    [delivery, notRelevant],
  );

  // A card's not relevant state ends once the live board no longer has it open (cleared, or answered meanwhile).
  useEffect(() => {
    setNotRelevant((s) => {
      const open = new Set(board.decisions.filter((d) => !d.answer).map((d) => d.id));
      const done = Object.keys(s).filter((id) => !open.has(id) && !notRelevantInFlight.current.has(id));
      if (done.length === 0) return s;
      const next = { ...s };
      for (const id of done) {
        delete next[id];
        notRelevantSent.current.delete(id);
      }
      return next;
    });
  }, [board, notRelevant]);

  const decisions = useMemo(() => board.decisions.map((decision) => {
    const local = answers[decision.id]?.payload;
    const answer = decision.answer ?? (wasReraised(decision, local?.answered_at) ? undefined : local);
    return { decision, answer };
  }), [board.decisions, answers]);
  const entries = useMemo(() => decisions.map(({ decision, answer }) => decisionEntry(decision, answer)), [decisions]);
  useSearchEntries(entries);
  const history = decisions.filter(({ answer }) => answer);

  // High first, then medium, then low; oldest first within a level. Unsaved taps count already.
  // Shown as one section per level that has cards.
  const queue = sortByPriority(
    needsYou(board.decisions, answers).map((d) => (priorityOverride[d.id] ? { ...d, priority: priorityOverride[d.id] } : d)),
  );
  const marker = deliveryMarker(answers, Boolean(WEBHOOK_URL));

  return (
    <div className="page">
      <header className="top">
        <h1 className="wordmark">
          <span className="dot" aria-hidden="true" />
          Ethan's Action Board
        </h1>
        {marker && (
          <span className="marker" role="status">
            {marker}
          </span>
        )}
        {holds?.holds && (
          <a className="card-link" href="#holds" onClick={(event) => {
            if (!onOpenHolds || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
            event.preventDefault();
            onOpenHolds();
          }}>{holds.holds.length} active holds</a>
        )}
        <span className="top-meta">{headerDate(now)} · local</span>
      </header>

      <main className="shell">
        <section className="needs-you">
          <h2 className="kicker">
            Needs you <span className="n">{queue.length}</span>
          </h2>
          {queue.length === 0 ? (
            <p className="empty">Nothing needs you right now.</p>
          ) : (
            <>
              <div className="queue">
                {groupByPriority(queue).map(({ level, items }) => (
                  <section key={level} className="priority-section" data-level={level} aria-labelledby={`level-${level}`}>
                    <h3 className="priority-heading" id={`level-${level}`}>
                      {PRIORITY_LABEL[level]} <span className="n">{items.length}</span>
                    </h3>
                    <div className="queue-group">
                      {items.map((d) => (
                        <DecisionCard
                          key={d.id}
                          decision={d}
                          // Numbers run on across sections, in display order.
                          index={queue.indexOf(d) + 1}
                          onAnswer={choose}
                          onClarify={requestClarify}
                          clarify={clarifying[d.id]}
                          now={now}
                          onPriority={changePriority}
                          priorityError={Boolean(priorityFailed[d.id])}
                          onNotRelevant={markNotRelevant}
                          notRelevant={notRelevant[d.id]}
                        />
                      ))}
                    </div>
                  </section>
                ))}
              </div>
              <div className="queue-end" aria-hidden="true">
                End of queue
              </div>
            </>
          )}
          {history.length > 0 && (
            <details className="decision-history" open={historyOpen} onToggle={(e) => setHistoryOpen(e.currentTarget.open)}>
              <summary>{DECISION_HISTORY} ({history.length})</summary>
              {historyOpen && (
                <div className="queue-group">
                  {history.map(({ decision, answer }) => answer && <AnsweredDecision key={decision.id} decision={decision} answer={answer} />)}
                </div>
              )}
            </details>
          )}
        </section>

        <aside className="glance">
          <TodoList renderMessage={renderMessage} />
        </aside>
      </main>

      {(prsPanel || payrollPanel || documentsPanel || brachiePanel) && (
        <PrFeedProvider prsPanel={prsPanel} payrollPanel={payrollPanel} documentsPanel={documentsPanel} brachiePanel={brachiePanel}>
          {prsPanel && createPortal(<PrsTab glance={board.glance} hot={board.hot} renderMessage={renderMessage} />, prsPanel)}
          {payrollPanel && createPortal(<PayrollTab glance={board.glance} hot={board.hot} renderMessage={renderMessage} />, payrollPanel)}
          {documentsPanel && createPortal(<DocumentsTab glance={board.glance} hot={board.hot} renderMessage={renderMessage} />, documentsPanel)}
          {brachiePanel && createPortal(<BrachieTab renderMessage={renderMessage} />, brachiePanel)}
        </PrFeedProvider>
      )}
      {crmPanel && createPortal(<CrmTab renderMessage={renderMessage} />, crmPanel)}
      {holdsPanel && holds && createPortal(<HoldsTab {...holds} renderMessage={renderMessage} />, holdsPanel)}
      {usagePanel && createPortal(<UsageTab visible={usageOpen} now={now} />, usagePanel)}

      <footer className="footer">Board updated {new Date(board.updated_at).toLocaleString()}</footer>

      <div className="toasts" aria-live="polite">
        {toasts.map((t) => (
          <div key={t.id} className="toast">
            {t.text}
          </div>
        ))}
      </div>
    </div>
  );
}
