import { useMemo, type ReactNode } from "react";
import type { Documents, DocumentsTicket } from "./data/types";
import type { BoardItem } from "./messages";
import { etTime, PAYROLL_COLUMNS, progressSummary, PROJECT_COUNTS_NOTE } from "./payroll";
import { ProgressBar } from "./ProgressBar";
import { countFields, searchId, type SearchEntry } from "./search";
import { useSearchEntries } from "./searchContext";

const STATUS = {
  started: { label: "In progress", order: 0 },
  backlog: { label: "To Do", order: 1 },
  unstarted: { label: "To Do", order: 1 },
  completed: { label: "Done", order: 2 },
};
const ticketOrder = (a: DocumentsTicket, b: DocumentsTicket) =>
  STATUS[a.status_type].order - STATUS[b.status_type].order ||
  a.id.localeCompare(b.id, "en", { numeric: true });

type EpicSectionProps = {
  data: Documents;
  heading: string;
  progressLabel: string;
  tab: "documents" | "crm";
  renderMessage?: (item: BoardItem) => ReactNode;
};

export function EpicSection({ data, heading, progressLabel, tab, renderMessage }: EpicSectionProps) {
  const { parent, counts, tickets, updated_at } = data;
  const sectionId = `${tab}-project`;
  const sorted = useMemo(() => [...tickets].sort(ticketOrder), [tickets]);
  const entries = useMemo<SearchEntry[]>(() => [
    { tab, id: sectionId, section: "Epic", title: parent.title,
      fields: [heading, parent.id, parent.url, etTime(updated_at), PROJECT_COUNTS_NOTE, ...countFields(counts)] },
    ...sorted.map((t): SearchEntry => ({
      tab, id: searchId("ticket", t.id), section: "Tickets", title: t.title,
      fields: [t.id, t.url, t.status, STATUS[t.status_type].label, t.label],
    })),
  ], [counts, heading, parent, sectionId, sorted, tab, updated_at]);
  useSearchEntries(entries);

  return (
    <section className="payroll-milestones" data-search-id={sectionId}>
      <h2 className="kicker">
        {heading + " "}<span className="n">{counts.total} {counts.total === 1 ? "ticket" : "tickets"}</span>
      </h2>
      <p className="payroll-note">
        {PROJECT_COUNTS_NOTE}
        <br />
        Last updated <time dateTime={updated_at}>{etTime(updated_at)}</time>
        {" · "}
        <a href={parent.url} target="_blank" rel="noopener">{parent.id}</a>
      </p>
      <div className="payroll-wrap documents-counts">
        <table className="payroll-table milestone-table">
          <thead>
            <tr>
              <th scope="col">Epic</th>
              {PAYROLL_COLUMNS.map(({ key, label }) => <th scope="col" className="num" key={key}>{label}</th>)}
            </tr>
          </thead>
          <tbody>
            <tr>
              <th scope="row">
                <a href={parent.url} target="_blank" rel="noopener">
                  <span className="payroll-id">{parent.id}</span>{" "}
                  <span className="payroll-name">{parent.title}</span>
                </a>
                <ProgressBar done={counts.done} total={counts.total} label={progressLabel} />
                {renderMessage?.({
                  item_section: "epic",
                  item_id: parent.id,
                  item_title: `${parent.id}: ${parent.title}`,
                  item_link: parent.url,
                  item_status: progressSummary(counts),
                  item_context: `View: ${heading}. ${parent.id} "${parent.title}"`,
                })}
              </th>
              {PAYROLL_COLUMNS.map(({ key }) => <td className="num" key={key}>{counts[key]}</td>)}
            </tr>
          </tbody>
        </table>
      </div>
      <h3 className="kicker">Tickets</h3>
      {sorted.length === 0 ? <p className="empty">No tickets yet.</p> : (
        <ul className="documents-tickets payroll-wrap">
          {sorted.map((t) => (
            <li key={t.id} data-search-id={searchId("ticket", t.id)}>
              <div className="documents-ticket-title">
                <a className="payroll-id" href={t.url} target="_blank" rel="noopener">{t.id}</a>
                <span>{t.title}</span>
              </div>
              <div className="documents-ticket-meta">
                <span className="documents-status" data-status={t.status_type}>{STATUS[t.status_type].label}</span>
                {t.label && <span>{t.label}</span>}
              </div>
              {renderMessage?.({
                item_section: "ticket",
                item_id: t.id,
                item_title: `${t.id}: ${t.title}`,
                item_link: t.url,
                item_status: t.status,
                item_context: `View: ${heading}. ${t.id} "${t.title}"`,
              })}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
