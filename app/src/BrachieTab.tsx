import type { ReactNode } from "react";
import { autoCopyOf, autoPrs, fixOn, PROD, stages, type BrachiePr } from "./brachie";
import { brachieHotfixes } from "./data/brachie-hotfixes";
import type { TrackedPr } from "./feedTypes";
import type { BoardItem } from "./messages";
import { etTime } from "./payroll";
import { useSharedPrFeed } from "./PrFeedContext";
import { prMessageItem } from "./prMessages";
import { ProgressBar } from "./ProgressBar";
import { LINEAR_ISSUE } from "./testable";

const VIEW = brachieHotfixes.title;
const prUrl = (repo: string, number: number) => `https://github.com/ROWSHR/${repo}/pull/${number}`;
const STAGES = stages("rows-frontend").map((s) => s.label);

function prState(live?: TrackedPr) {
  if (!live) return "No live data";
  const state = live.draft && live.state === "OPEN" ? "Draft" : live.state[0] + live.state.slice(1).toLowerCase();
  const review = live.state === "OPEN" && live.review_decision ? `, ${live.review_decision.toLowerCase().replace(/_/g, " ")}` : "";
  return `${state} into ${live.base}${review}`;
}

// Temporary, locked project: the list is data/brachie-hotfixes.ts (no ab command writes it), the status is the live feed.
export function BrachieTab({ renderMessage }: { renderMessage?: (item: BoardItem) => ReactNode }) {
  const { feed } = useSharedPrFeed();
  const { intro, source, sourceLabel, prs, tickets } = brachieHotfixes;
  const livePrs = feed.tracked_prs ?? [];
  const liveTickets = feed.tracked_tickets ?? [];
  const listed = prs.map((pr) => ({
    repo: pr.repo, number: pr.number, client: pr.client, note: pr.note, name: `${pr.purpose} #${pr.number}`,
    live: livePrs.find((row) => row.repo === pr.repo && row.number === pr.number), on: fixOn(pr, livePrs),
  }));
  const auto = autoPrs(livePrs).map((live) => {
    const repo = live.repo as BrachiePr["repo"];
    const copyOf = autoCopyOf(live, livePrs);
    const client = tickets.find((t) => t.id === live.ticket)?.client ??
      listed.find((row) => row.live?.ticket === live.ticket)?.client ?? "—";
    const purpose = live.title.replace(/\[?\b[A-Z][A-Z0-9]*-\d+\b\]?:?\s*/gi, "").trim() || live.title;
    return {
      repo, number: live.number, client, live, name: `${purpose} #${live.number}`,
      note: `Auto: hotfix label, ${live.ticket}${copyOf ? `, copy of #${copyOf}` : ""}`,
      on: copyOf ? fixOn({ repo, number: copyOf }, livePrs) : new Set(live.on),
    };
  });
  const rows = [...listed, ...auto].map((row) => ({ ...row, done: Boolean(row.on?.has(PROD[row.repo])) }));
  const ticketRows = tickets.map((t) => ({ t, live: liveTickets.find((row) => row.id === t.id) }));
  const done = rows.filter((r) => r.done).length + ticketRows.filter((r) => r.live?.status_type === "completed").length;
  const total = rows.length + ticketRows.length;
  return (
    <main className="payroll">
      <section className="payroll-milestones" data-search-id="brachie-project">
        <h2 className="kicker">
          {VIEW} <span className="n">{total} items</span>{" "}
          <span className="chip">Temporary</span> <span className="chip">Locked</span>
        </h2>
        <p className="payroll-note">
          {intro}<a href={source} target="_blank" rel="noopener">{sourceLabel}</a>.
          Locked: no ab command writes this list (data/brachie-hotfixes.ts). Status is live from GitHub and Linear.
          New PRs with the hotfix label on these tickets (except payroll tracking) or the listed PRs' tickets join on their own.
          <br />
          {feed.fetched_at ? <>Live as of <time dateTime={feed.fetched_at}>{etTime(feed.fetched_at)}</time></> : "Waiting for the feed"}
          {feed.tracked_error && <> · {feed.tracked_error}</>}
        </p>
        <ProgressBar done={done} total={total} label={`${VIEW} on prod or done`} />
        <h3 className="kicker">Pull requests <span className="n">{rows.length}</span></h3>
        <div className="payroll-wrap">
          <table className="payroll-table milestone-table">
            <thead>
              <tr>
                {["PR", "Client", "State", ...STAGES].map((label) => <th key={label} scope="col">{label}</th>)}
              </tr>
            </thead>
            <tbody>
              {rows.map(({ repo, number, client, note, live, on, name }) => (
                <tr key={`${repo}#${number}`} data-brachie-pr={`${repo}#${number}`}>
                  <th scope="row">
                    <a href={prUrl(repo, number)} target="_blank" rel="noopener">{name}</a>
                    <div className="payroll-id">{repo}{note && ` · ${note}`}</div>
                    {renderMessage?.(prMessageItem({ link: prUrl(repo, number), repo, number, title: name, state: live?.state }, VIEW))}
                  </th>
                  <td>{client}</td>
                  <td>{live ? <span className={`hotfix-chip hotfix-${live.draft && live.state === "OPEN" ? "draft" : live.state.toLowerCase()}`}>{prState(live)}</span> : prState()}</td>
                  {stages(repo).map(({ label, branch }) => (
                    <td key={label} title={branch}>{!on ? "—" : on.has(branch) ? "Yes" : "Not yet"}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <h3 className="kicker">Tickets with no PR yet <span className="n">{ticketRows.length}</span></h3>
        <div className="payroll-wrap">
          <table className="payroll-table milestone-table">
            <thead>
              <tr>
                {["Ticket", "Client", "Status", "Assignee", "Priority", "Blocked by", "PRs"].map((label) => <th key={label} scope="col">{label}</th>)}
              </tr>
            </thead>
            <tbody>
              {ticketRows.map(({ t, live }) => {
                const url = live?.url || LINEAR_ISSUE + t.id;
                return (
                  <tr key={t.id} data-brachie-ticket={t.id}>
                    <th scope="row">
                      <a href={url} target="_blank" rel="noopener">{t.purpose} {t.id}</a>
                      {t.payroll_tracking && <> <span className="chip">Payroll tracking</span></>}
                      <div className="payroll-id">{t.area}{t.note && ` · ${t.note}`}</div>
                      {renderMessage?.({
                        item_section: "ticket",
                        item_id: t.id,
                        item_title: `${t.id}: ${t.purpose}`,
                        item_link: url,
                        item_status: live?.status,
                        item_context: `View: ${VIEW}. ${t.id} "${t.purpose}" (${t.client})${t.payroll_tracking ? ", payroll tracking, not a hotfix" : ""}`,
                      })}
                    </th>
                    <td>{t.client}</td>
                    <td>{live?.status ?? "No live data"}</td>
                    <td>{live ? live.assignee || "Unassigned" : "—"}</td>
                    <td>{live?.priority || "—"}</td>
                    <td>{live ? live.blocked_by.join(", ") || "None" : "—"}</td>
                    <td>{live?.prs.length ? live.prs.map((link) => (
                      <div key={link}><a href={link} target="_blank" rel="noopener">#{link.split("/").pop()}</a></div>
                    )) : "—"}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>
    </main>
  );
}
