import { useState } from "react";
import type { Choice, Decision, DetailSection, Priority } from "./data/types";
import { choiceText, type AppChoice } from "./delivery";
import { bareUrl, Link, linkify } from "./linkify";
import { splitContextSegments } from "./mermaid";
import { MermaidDiagram } from "./MermaidDiagram";
import { effectivePriority, PRIORITIES, PRIORITY_LABEL } from "./priority";
import { searchId } from "./search";
import { stampOf } from "./stamp";

// "Explain this better" for one card: sending, sent and waiting for Six to reword it, or the last send failed.
export type ClarifyState = { status: "sending" } | { status: "rewording"; snapshot: string } | { status: "failed"; http: number | null };

// "Not relevant anymore" for one card: telling Six and clearing it ("sending"), cleared and waiting for the live
// board to drop it ("clearing"), or the last try failed. sent: the webhook already got a 2xx, so a retry only clears.
export type NotRelevantState = { status: "sending"; sent: boolean } | { status: "clearing" } | { status: "failed"; sent: boolean };

type Props = {
  decision: Decision;
  index: number;
  onAnswer: (d: Decision, pick: AppChoice) => void;
  onClarify?: (d: Decision) => void;
  clarify?: ClarifyState;
  // The board's shared clock (useNow); the current time when absent.
  now?: Date;
  // A tap on a priority segment that is not the active one.
  onPriority?: (d: Decision, level: Priority) => void;
  // The last priority save for this card failed.
  priorityError?: boolean;
  // "Not relevant anymore": tells Six, then clears the card from the board.
  onNotRelevant?: (d: Decision) => void;
  notRelevant?: NotRelevantState;
};

type Block = { label?: string; items: string[]; ordered?: boolean };

// Groups details into lists: consecutive bare strings share one unlabeled list, each object is its own
// labeled list. Malformed entries (a bad hand edit of board.ts) are skipped so they cannot crash the card.
function detailBlocks(details: unknown): Block[] {
  if (!Array.isArray(details)) return [];
  const blocks: Block[] = [];
  for (const e of details) {
    if (typeof e === "string") {
      if (!e.trim()) continue;
      const last = blocks[blocks.length - 1];
      if (last && last.label === undefined) last.items.push(e);
      else blocks.push({ items: [e] });
    } else if (e && typeof e === "object") {
      const { label, items, ordered } = e as DetailSection;
      if (typeof label !== "string" || !label.trim() || !Array.isArray(items)) continue;
      const kept = items.filter((x) => typeof x === "string" && x.trim());
      if (kept.length) blocks.push({ label, items: kept, ordered: ordered === true });
    }
  }
  return blocks;
}

// Single-select: one click answers. Multi-select: options toggle and Submit confirms.
// Every open card has a free-text field so Ethan can answer in his own words.
export function DecisionCard({ decision, index, onAnswer, onClarify, clarify, now, onPriority, priorityError, onNotRelevant, notRelevant }: Props) {
  const [picked, setPicked] = useState<string[]>([]);
  const [text, setText] = useState("");
  const multi = Boolean(decision.multiSelect);
  const custom = text.trim();
  const qid = `q-${decision.id}`;
  const tid = `t-${decision.id}`;
  const title = decision.title?.trim() ? decision.title : null;
  const link = (decision as Decision & { link?: string }).link;
  const sourceUrl = typeof link === "string" && /^https?:\/\//i.test(link.trim()) ? link.trim() : null;
  const footerUrl = decision.card_ref ? bareUrl(decision.card_ref) : null;
  // "Today" follows the shared clock, so a stamp gains its date after midnight Eastern with no new board data.
  const stamp = stampOf(decision, now ?? new Date());
  const toggle = (id: string) => setPicked((p) => (p.includes(id) ? p.filter((x) => x !== id) : [...p, id]));
  const priority = effectivePriority(decision);

  return (
    <article className="card" data-search-id={searchId("decision", decision.id)} data-decision-id={decision.id} data-priority={priority} aria-labelledby={title ? `${tid} ${qid}` : qid}>
      {title && (
        <h3 className="card-title" id={tid}>
          {title}
        </h3>
      )}
      <DecisionContext context={decision.context} diagram={decision.diagram} />
      {sourceUrl && sourceUrl !== footerUrl && <Link className="evidence" href={sourceUrl}>{sourceUrl}</Link>}
      <div className="card-top">
        <span className="idx" aria-hidden="true">
          {index}
        </span>
        <p className="question" id={qid}>
          {linkify(decision.question)}
        </p>
        {/* Top right: when the card came in and the priority control. */}
        <div className="card-meta">
          {stamp && (
            <p className="stamp">
              <time dateTime={stamp.iso} title={stamp.full}>
                {stamp.verb} {stamp.when}
              </time>
            </p>
          )}
          {/* Priority: the active segment is the badge (its color and its label). Tapping another one changes it. */}
          <div className="priority" role="group" aria-label="Priority">
            {PRIORITIES.map((p) => (
              <button
                key={p}
                type="button"
                className={`priority-seg priority-${p}`}
                aria-pressed={p === priority}
                onClick={() => p !== priority && onPriority?.(decision, p)}
              >
                {PRIORITY_LABEL[p]}
              </button>
            ))}
          </div>
          {priorityError && (
            <p className="priority-error" role="alert">
              Could not save priority. Try again.
            </p>
          )}
        </div>
      </div>
      {decision.blocks && <p className="card-blocks">Blocks: {decision.blocks}</p>}
      <DecisionDetails details={decision.details} />
      <p className="after">
        <span className="after-label">After you answer:</span> {linkify(decision.what_happens_after)}
      </p>

      <div className="options" role="group" aria-labelledby={qid}>
        {decision.options.map((o, i) =>
          multi ? (
            <button
              key={o.id}
              type="button"
              className="btn toggle"
              aria-pressed={picked.includes(o.id)}
              onClick={() => toggle(o.id)}
            >
              <span className="box" aria-hidden="true" />
              {o.label}
            </button>
          ) : (
            <button key={o.id} type="button" className={i === 0 ? "btn" : "btn ghost"} onClick={() => onAnswer(decision, o.id)}>
              {o.label}
            </button>
          ),
        )}
      </div>

      {multi && (
        <div className="submit-row">
          <button type="button" className="btn" disabled={picked.length === 0} onClick={() => onAnswer(decision, picked)}>
            Submit
          </button>
          <span className="hint">{picked.length === 0 ? "Pick one or more" : `${picked.length} of ${decision.options.length} selected`}</span>
        </div>
      )}

      <form
        className="custom"
        onSubmit={(e) => {
          e.preventDefault();
          if (custom) onAnswer(decision, { custom });
        }}
      >
        <input
          className="custom-input"
          type="text"
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            // Single-line field: only a plain Enter answers, through the form like Send answer. Enter with a
            // modifier does nothing (browsers would otherwise submit on Shift/Ctrl+Enter), nor does IME Enter.
            if (e.key !== "Enter" || e.nativeEvent.isComposing || e.keyCode === 229) return;
            e.preventDefault();
            if (!(e.shiftKey || e.metaKey || e.ctrlKey || e.altKey)) e.currentTarget.form?.requestSubmit();
          }}
          aria-label="Your own answer"
          placeholder="None of these? Write your own answer"
        />
        <button type="submit" className="btn" disabled={!custom}>
          Send answer
        </button>
      </form>

      {/* Footer: the evidence link on the left; "Explain this better" and "Not relevant anymore" on the right. */}
      <div className="card-foot">
        {decision.card_ref && <CardRef text={decision.card_ref} />}
        <div className="not-relevant">
          <button
            type="button"
            className="clarify-btn"
            disabled={clarify?.status === "sending" || clarify?.status === "rewording"}
            onClick={() => onClarify?.(decision)}
          >
            <svg className="clarify-icon" width="12" height="12" viewBox="0 0 12 12" aria-hidden="true" focusable="false">
              <path d="M6 0.5C6.4 3.6 8.4 5.6 11.5 6 8.4 6.4 6.4 8.4 6 11.5 5.6 8.4 3.6 6.4 0.5 6 3.6 5.6 5.6 3.6 6 0.5Z" />
            </svg>
            Explain this better
          </button>
          {clarify?.status === "rewording" && (
            <p className="clarify-status" role="status">
              Rewording...
            </p>
          )}
          {clarify?.status === "failed" && (
            <p className="clarify-error" role="alert">
              {clarify.http === null ? "Could not send. Try again." : `Could not send (HTTP ${clarify.http}). Try again.`}
            </p>
          )}
          {(notRelevant?.status === "sending" || notRelevant?.status === "clearing") && (
            <p className="not-relevant-status" role="status">
              Clearing...
            </p>
          )}
          {notRelevant?.status === "failed" && (
            <p className="not-relevant-error" role="alert">
              {notRelevant.sent ? "Sent to Six, but could not clear. Try again." : "Could not send. Try again."}
            </p>
          )}
          <button
            type="button"
            className="not-relevant-btn"
            disabled={notRelevant?.status === "sending" || notRelevant?.status === "clearing"}
            onClick={() => onNotRelevant?.(decision)}
          >
            Not relevant anymore
          </button>
        </div>
      </div>
    </article>
  );
}

function DecisionContext({ context, diagram }: Pick<Decision, "context" | "diagram">) {
  return (
    <>
      {context && splitContextSegments(context).map((segment, index) =>
        segment.kind === "mermaid" ? (
          <MermaidDiagram key={index} code={segment.code} />
        ) : segment.text.trim() ? (
          <p key={index} className="context">{linkify(segment.text)}</p>
        ) : null,
      )}
      {diagram?.trim() && <MermaidDiagram code={diagram} />}
    </>
  );
}

function DecisionDetails({ details }: { details: Decision["details"] }) {
  const blocks = detailBlocks(details);
  if (!blocks.length) return null;
  return (
    <div className="details">
      {blocks.map((b, i) => {
        const List = b.ordered ? "ol" : "ul";
        return (
          <div key={i} className="details-block">
            {b.label !== undefined && <p className="details-label">{linkify(b.label)}</p>}
            <List>
              {b.items.map((t, j) => (
                <li key={j}>{linkify(t)}</li>
              ))}
            </List>
          </div>
        );
      })}
    </div>
  );
}

export function AnsweredDecision({ decision, answer }: { decision: Decision; answer: Choice }) {
  return (
    <article className="card" data-search-id={searchId("decision", decision.id)}>
      {decision.title?.trim() && <h3 className="card-title">{decision.title}</h3>}
      <DecisionContext context={decision.context} diagram={decision.diagram} />
      <p className="question">{linkify(decision.question)}</p>
      {decision.blocks && <p className="stamp">Blocks: {decision.blocks}</p>}
      <DecisionDetails details={decision.details} />
      <p className="after"><span className="after-label">After you answer:</span> {linkify(decision.what_happens_after)}</p>
      <div className="details">
        <ul>{decision.options.map((option) => <li key={option.id}>{option.label}</li>)}</ul>
      </div>
      <p className="after"><span className="after-label">Answer:</span> {linkify(choiceText(answer))}</p>
      {decision.link && decision.link !== decision.card_ref && <CardRef text={decision.link} />}
      {decision.card_ref && <CardRef text={decision.card_ref} />}
    </article>
  );
}

// A bare URL ref is itself the link, keeping the .evidence look. Other refs stay a span, with any URLs inside linked.
function CardRef({ text }: { text: string }) {
  const url = bareUrl(text);
  if (url) return <Link className="evidence" href={url}>{text}</Link>;
  return <span className="evidence">{linkify(text)}</span>;
}
