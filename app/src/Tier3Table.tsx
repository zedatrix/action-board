import { useState } from "react";
import type { Tier3Pr } from "./feedTypes";
import { MessageSixBodyTarget } from "./MessageSix";
import { CI_LABEL, linkKey } from "./prFeed";
import { prMessageItem, type RenderPrMessage } from "./prMessages";
import { searchId, type SearchEntry } from "./search";
import { CALLY_LABEL, ethanLabel, isTier3Ready, tier3HumanApprovalLabel, tier3HumanApprovers } from "./tier3";

const TIER3_SECTION = "Tier 3 Reviews";
const AUTHORS_KEY = "ab.tier3.authors";
const CALLY_CHIP = { approved: "ci-passing", changes_requested: "ci-failing", stale: "ci-pending", pending: "ci-pending" };

const ciLabel = (pr: Tier3Pr) => pr.ci === "none" ? "none" : CI_LABEL[pr.ci];
const rowId = (pr: Tier3Pr) => searchId("tier3-pr", linkKey(pr.link));

export function tier3Entry(pr: Tier3Pr): SearchEntry {
  return {
    tab: "prs", section: TIER3_SECTION, id: rowId(pr), title: pr.title,
    fields: [pr.repo, pr.number, `#${pr.number}`, pr.link, pr.author, pr.ticket?.id,
      CALLY_LABEL[pr.cally], tier3HumanApprovalLabel(pr), ...tier3HumanApprovers(pr),
      ethanLabel(pr), ciLabel(pr)],
  };
}

export function Tier3Table({ rows, hiddenCount, loaded, error, renderMessage }: {
  rows: Tier3Pr[]; hiddenCount: number; loaded: boolean; error?: string; renderMessage?: RenderPrMessage;
}) {
  const [picked, setPicked] = useState<string[]>(() => JSON.parse(localStorage.getItem(AUTHORS_KEY) ?? "[]"));
  const authors = [...new Set(rows.map((pr) => pr.author))].sort((a, b) => a.localeCompare(b));
  const active = picked.filter((a) => authors.includes(a));
  const shown = active.length ? rows.filter((pr) => active.includes(pr.author)) : rows;
  const pick = (next: string[]) => { setPicked(next); localStorage.setItem(AUTHORS_KEY, JSON.stringify(next)); };
  const toggle = (a: string) => pick(active.includes(a) ? active.filter((x) => x !== a) : [...active, a]);
  return (
    <section className="panel tier3" data-section="tier3">
      <h3>{TIER3_SECTION} <span className="n">{active.length ? `${shown.length} of ${rows.length}` : rows.length}</span></h3>
      {authors.length > 1 && (
        <div className="tier3-authors" role="group" aria-label="Filter by author">
          <button type="button" className="chip" aria-pressed={!active.length} onClick={() => pick([])}>All</button>
          {authors.map((a) => (
            <button key={a} type="button" className="chip" aria-pressed={active.includes(a)} onClick={() => toggle(a)}>{a}</button>
          ))}
        </div>
      )}
      {error && <p className="pr-feed-error" role="status">Tier 3 feed error: {error}</p>}
      {rows.length === 0 ? <p className="panel-empty">Nothing here.</p> : (
        <div className="tier3-wrap">
          <table className="tier3-table milestone-table">
            <thead>
              <tr>
                <th scope="col">Pull request</th>
                <th scope="col">Author</th>
                <th scope="col">Cally QA</th>
                <th scope="col">Human approvals</th>
                <th scope="col">Your approval</th>
                <th scope="col">CI</th>
                {renderMessage && <th scope="col">Six</th>}
              </tr>
            </thead>
            <tbody>
              {shown.map((pr) => <Tier3Row key={linkKey(pr.link)} pr={pr} renderMessage={renderMessage} />)}
            </tbody>
          </table>
        </div>
      )}
      {!loaded && <p className="tier3-note">Tier 3 data not loaded yet</p>}
      {hiddenCount > 0 && <p className="tier3-note">{hiddenCount} already approved by you at the current head are hidden</p>}
    </section>
  );
}

function Tier3Row({ pr, renderMessage }: { pr: Tier3Pr; renderMessage?: RenderPrMessage }) {
  const [bodyTarget, setBodyTarget] = useState<HTMLTableCellElement | null>(null);
  const ready = isTier3Ready(pr);
  const approvers = tier3HumanApprovers(pr).join(", ");
  const cally = CALLY_LABEL[pr.cally];
  return (
    <>
      <tr className={ready ? "tier3-ready" : undefined} data-tier3-pr={linkKey(pr.link)} data-search-id={rowId(pr)}>
        <th scope="row">
          <a href={pr.link} target="_blank" rel="noopener noreferrer">{pr.title}</a>
          <div className="tier3-meta">
            <span>{pr.repo} #{pr.number}</span>
            {pr.ticket && <a href={pr.ticket.url} target="_blank" rel="noopener noreferrer">{pr.ticket.id}</a>}
            {pr.requested && <span className="chip">requested</span>}
          </div>
        </th>
        <td>{pr.author}</td>
        <td><span className={`chip ci-chip ${CALLY_CHIP[pr.cally]}`}>{cally}</span></td>
        <td className="tier3-human-approvals">
          <span className={`chip ci-chip ${ready ? "ci-passing" : "ci-pending"}`} title={approvers || undefined}>
            {tier3HumanApprovalLabel(pr)}
          </span>
          {approvers && <div className="tier3-approvers" title={approvers}>{approvers}</div>}
        </td>
        <td>{ethanLabel(pr)}</td>
        <td><span className={`chip ci-chip ci-${pr.ci}`}>{ciLabel(pr)}</span></td>
        {renderMessage && <td className="tier3-message-button">
          <MessageSixBodyTarget.Provider value={bodyTarget}>
            {renderMessage({
              ...prMessageItem(pr, TIER3_SECTION),
              item_status: pr.ci === "none" ? `Cally: ${cally}` : ciLabel(pr),
            })}
          </MessageSixBodyTarget.Provider>
        </td>}
      </tr>
      {renderMessage && <tr className="tier3-message-body"><td colSpan={7} ref={setBodyTarget} /></tr>}
    </>
  );
}
