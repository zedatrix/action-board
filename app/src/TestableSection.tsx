import { useId, type ReactNode } from "react";
import type { PayrollMilestone, PayrollTestable } from "./data/types";
import type { BoardItem } from "./messages";
import { etTime } from "./payroll";
import { searchId } from "./search";
import { isNew, LINEAR_ISSUE, newestFirst, testableSince, whereHref } from "./testable";
import { useNow } from "./useNow";

// "Testable in the UI": what can be tried now, newest first. Items added in the last 24 hours
// carry a "new" badge that ages out on the shared clock, without new data or a reload.
export function TestableSection({ testable, milestones, view, renderMessage }: {
  testable: PayrollTestable;
  milestones: PayrollMilestone[];
  // The visible tab name, for the Message Six context.
  view: string;
  renderMessage?: (item: BoardItem) => ReactNode;
}) {
  const now = useNow();
  const heading = useId();
  const items = newestFirst(testable.items);
  return (
    <section className="testable" aria-labelledby={heading}>
      <h2 className="kicker" id={heading}>
        Testable in the UI <span className="n">{items.length}</span>
      </h2>
      <p className="payroll-note">
        Last updated <time dateTime={testable.updated_at}>{etTime(testable.updated_at)}</time>
      </p>
      {items.length === 0 ? (
        <p className="empty">Nothing testable yet.</p>
      ) : (
        <ul className="testable-list">
          {items.map((i) => {
            const m = milestones.find((x) => x.id === i.milestone);
            const url = LINEAR_ISSUE + i.ticket;
            const since = testableSince(i.testable_at);
            return (
              <li className="testable-item" key={i.ticket} data-search-id={searchId("testable", i.ticket)} data-ticket={i.ticket}>
                <div className="testable-head">
                  <span className="testable-title">{i.title}</span>
                  {isNew(i.added_at, now) && <span className="testable-new">new</span>}
                </div>
                <a className="testable-where" href={whereHref(i.where)} target="_blank" rel="noopener">
                  {i.where}
                </a>
                <p className="testable-how">{i.how_to_test}</p>
                {since && <p className="testable-since">Testable since <time dateTime={i.testable_at}>{since}</time></p>}
                <p className="testable-meta">
                  <a href={m ? m.url : LINEAR_ISSUE + i.milestone} target="_blank" rel="noopener">
                    {m ? `${m.key} ${m.title}` : i.milestone}
                  </a>
                  <a href={url} target="_blank" rel="noopener">
                    {i.ticket}
                  </a>
                  <a href={i.pr_url} target="_blank" rel="noopener">
                    PR
                  </a>
                </p>
                {renderMessage?.({
                  item_section: "ticket",
                  item_id: i.ticket,
                  item_title: `${i.ticket}: ${i.title}`,
                  item_link: url,
                  item_context: `View: ${view}, Testable in the UI. ${i.ticket} "${i.title}"`,
                })}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
