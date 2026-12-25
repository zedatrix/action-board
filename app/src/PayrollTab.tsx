import { useMemo, type ReactNode } from "react";
import { payroll } from "./data/payroll";
import { payrollTestable } from "./data/payroll-testable";
import type { BoardItem } from "./messages";
import { etTime, PAYROLL_COLUMNS, payrollTotals, progressSummary, PROJECT_COUNTS_NOTE } from "./payroll";
import { milestoneEntry, payrollTotalEntry, searchId, testableEntry } from "./search";
import { useSearchEntries } from "./searchContext";
import { ProjectPrs, type ProjectPrProps } from "./ProjectPrsSection";
import { ProgressBar } from "./ProgressBar";
import { TestableSection } from "./TestableSection";

// The Payroll project tab: one row per milestone from data/payroll.ts, plus a summed "All milestones" row,
// then "Testable in the UI" from data/payroll-testable.ts.
// Only this component is exported, so a payroll.ts or payroll-testable.ts edit hot-reloads this tab without re-running App.
export function PayrollTab({ renderMessage, ...prs }: ProjectPrProps & { renderMessage?: (item: BoardItem) => ReactNode }) {
  const { milestones, parent, updated_at } = payroll;
  const { items } = payrollTestable;
  const totals = useMemo(() => payrollTotals(milestones), [milestones]);
  const entries = useMemo(() => [
    { tab: "payroll" as const, id: "payroll-project", section: "Milestones", title: "Payroll project",
      fields: [parent.id, parent.url, etTime(updated_at), PROJECT_COUNTS_NOTE] },
    ...milestones.map(milestoneEntry),
    payrollTotalEntry(totals),
    ...items.map((item) => testableEntry(item, milestones.find((m) => m.id === item.milestone))),
  ], [items, milestones, parent, totals, updated_at]);
  useSearchEntries(entries);
  return (
    <main className="payroll">
      <section className="payroll-milestones" data-search-id="payroll-project">
      <h2 className="kicker">
        Payroll project <span className="n">{milestones.length}</span>
      </h2>
      <p className="payroll-note">
        {PROJECT_COUNTS_NOTE}
        <br />
        Last updated <time dateTime={updated_at}>{etTime(updated_at)}</time>
        {" · "}
        <a href={parent.url} target="_blank" rel="noopener">
          {parent.id}
        </a>
      </p>
      <div className="payroll-wrap">
        <table className="payroll-table milestone-table">
          <thead>
            <tr>
              <th scope="col">Milestone</th>
              {PAYROLL_COLUMNS.map((c) => (
                <th scope="col" className="num" key={c.key}>
                  {c.label}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {milestones.map((m) => (
              <tr key={m.id} data-search-id={searchId("milestone", m.id)}>
                <th scope="row">
                  <a href={m.url} target="_blank" rel="noopener">
                    <span className="payroll-name">
                      {m.key} {m.title}
                    </span>
                    <span className="payroll-id">{m.id}</span>
                  </a>
                  <ProgressBar done={m.done} total={m.total} label={`${m.id} progress`} />
                  {renderMessage?.({
                    item_section: "milestone",
                    item_id: m.id,
                    item_title: `${m.id}: ${m.title}`,
                    item_link: m.url,
                    item_status: progressSummary(m),
                    item_context: `View: Payroll project. ${m.id} "${m.title}"`,
                  })}
                </th>
                {PAYROLL_COLUMNS.map((c) => (
                  <td className="num" key={c.key}>
                    {m[c.key]}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr className="payroll-total" data-search-id="payroll-total">
              <th scope="row">
                All milestones
                <ProgressBar done={totals.done} total={totals.total} label="All milestones progress" />
              </th>
              {PAYROLL_COLUMNS.map((c) => (
                <td className="num" key={c.key}>
                  {totals[c.key]}
                </td>
              ))}
            </tr>
          </tfoot>
        </table>
      </div>
      </section>
      <div className="project-details">
        <TestableSection testable={payrollTestable} milestones={milestones} view="Payroll project" renderMessage={renderMessage} />
      </div>
      <ProjectPrs project="payroll" {...prs} />
    </main>
  );
}
