import type { ReactNode } from "react";
import type { HotfixTicket, PrFeedItem } from "./feedTypes";
import type { HotfixClearAction } from "./hotfixStateApi";
import { isHotfixReady, linkKey } from "./prFeed";
import { prMessageItem, type RenderPrMessage } from "./prMessages";
import { searchId, type SearchEntry } from "./search";

const SECTION = "Hotfixes";
type Clear = (key: string, action: HotfixClearAction) => Promise<void>;

export function hotfixTicketEntry(ticket: HotfixTicket): SearchEntry {
  return {
    tab: "prs", section: SECTION, id: searchId("hotfix-ticket", ticket.id), title: `${ticket.id} ${ticket.title}`,
    fields: [ticket.id, ticket.status, ticket.url, isHotfixReady(ticket) ? "Ready" : undefined],
  };
}

export function HotfixActions({ rowKey, label, clear }: { rowKey: string; label: string; clear: Clear }) {
  return (
    <div className="hotfix-actions">
      <button type="button" aria-label={`Done ${label}`} onClick={() => void clear(rowKey, "done")}>Done</button>
      <button type="button" aria-label={`Dismiss ${label}`} onClick={() => void clear(rowKey, "dismiss")}>Dismiss</button>
    </div>
  );
}

type HotfixMessageProps = { byLink: ReadonlyMap<string, PrFeedItem>; renderMessage?: RenderPrMessage };

export function HotfixTable({ tickets, orphans, error, clear, byLink, renderMessage }: {
  tickets: HotfixTicket[]; orphans: ReactNode[]; error: string; clear: Clear;
} & HotfixMessageProps) {
  const count = tickets.length + orphans.length;
  return (
    <section className="panel" data-section="hotfix">
      <h3>{SECTION} <span className="n">{count}</span></h3>
      {error && <p className="hotfix-error" role="alert">{error}</p>}
      {count === 0 ? <p className="panel-empty">Nothing here.</p> : (
        <ul>
          {tickets.map((ticket) => <HotfixTicketRow key={ticket.id} ticket={ticket} clear={clear}
            byLink={byLink} renderMessage={renderMessage} />)}
          {orphans}
        </ul>
      )}
    </section>
  );
}

function HotfixTicketRow({ ticket, clear, byLink, renderMessage }: { ticket: HotfixTicket; clear: Clear } & HotfixMessageProps) {
  const ready = isHotfixReady(ticket);
  const title = <span className="title"><span className="tid">{ticket.id}</span>{" "}{ticket.title}</span>;
  return (
    <li className="hotfix-ticket" data-hotfix-ticket={ticket.id} data-ready={ready ? "true" : undefined}
      data-search-id={searchId("hotfix-ticket", ticket.id)}>
      <div className="hotfix-parent">
        {ticket.url ? <a className="item" href={ticket.url} target="_blank" rel="noopener noreferrer">{title}</a> :
          <div className="item">{title}</div>}
        <div className="hotfix-ticket-meta">
          {ticket.status && <span className="hotfix-status" title="Linear status" data-completed={ticket.completed ? "true" : undefined}><span aria-hidden="true" />Linear: {ticket.status}</span>}
          {ready && <span className="hotfix-chip hotfix-merged" title="ready to clear">Ready</span>}
        </div>
        <HotfixActions rowKey={ticket.id} label={ticket.id} clear={clear} />
      </div>
      <ul className="hotfix-children" aria-label={`Pull requests for ${ticket.id}`}>
        {ticket.prs.length === 0 && <li className="hotfix-muted">No PRs yet</li>}
        {ticket.prs.map((pr) => {
          const state = pr.state.toLowerCase();
          const key = linkKey(pr.link);
          return (
            <li key={key} data-hotfix-pr={key} data-pr-state={pr.state}>
              <span className="hotfix-chip">{pr.repo === "rows-backend" ? "backend" : "frontend"}</span>
              <a href={pr.link} target="_blank" rel="noopener noreferrer">#{pr.number} {pr.title}</a>
              <span className="hotfix-chip" title="Target branch">{pr.base || "—"}</span>
              <span className={`hotfix-chip hotfix-${state}`}>{state}</span>
              {renderMessage?.(prMessageItem({ ...pr, author: byLink.get(key)?.author, ticket }, SECTION))}
            </li>
          );
        })}
      </ul>
    </li>
  );
}
