import { useMemo } from "react";
import type { Board } from "./data/types";
import { githubUrl } from "./feedTypes";
import { etTime } from "./payroll";
import { CI_LABEL, linkKey, reviewerLine } from "./prFeed";
import { useSharedPrFeed } from "./PrFeedContext";
import { projectPrRows, ticketKeys, type Project, type ProjectPrRow } from "./projectPrs";
import { DEFAULT_LOGIN, isHot, PR_ORIGIN_LABEL, repoOf, withFeedBranches, type HotMap } from "./prs";
import { prEntry, searchId } from "./search";
import { useSearchEntries } from "./searchContext";
import { LINEAR_ISSUE } from "./testable";

export type ProjectPrProps = {
  glance?: Board["glance"];
  hot?: HotMap;
};

const EMPTY_GLANCE: Board["glance"] = { waiting: [], tickets: [] };
const HEADING = "Pull requests";
const rowId = (key: string) => searchId("project-pr", key);

function prDetails(row: ProjectPrRow, login: string) {
  const { item, feed, origin } = row;
  const pr = withFeedBranches(row);
  const title = item.title || feed?.title || "";
  const author = feed?.author || (origin === "others" ? row.item.author : login);
  const number = feed?.number || /\/pull\/(\d+)/i.exec(item.link ?? "")?.[1];
  const repo = repoOf(pr);
  const reference = repo && number ? `${repo} #${number}` : "";
  const [ticketId] = ticketKeys(`${title} ${feed?.title ?? ""} ${pr.head ?? ""}`);
  const ticket = feed?.ticket ?? (ticketId ? { id: ticketId, url: LINEAR_ISSUE + ticketId } : undefined);
  const ci = feed && feed.ci !== "none" ? CI_LABEL[feed.ci] : "No CI checks";
  return { title, author, reference, ticket, ci };
}

export function ProjectPrs({ project, glance = EMPTY_GLANCE, hot }:
  ProjectPrProps & { project: Project }) {
  const { feed } = useSharedPrFeed();
  const login = feed.github?.login || DEFAULT_LOGIN;
  const rows = useMemo(() => projectPrRows(glance, feed).filter((row) => row.project === project)
    .map((row) => ({ row, ...prDetails(row, login) })), [feed, glance, login, project]);
  const entries = useMemo(() => rows.map(({ row, title, author, reference, ticket, ci }) => ({
    ...prEntry(row.key, HEADING, row, [author, reference, ticket?.id, ticket?.url, ticket?.title, ci,
      PR_ORIGIN_LABEL[row.origin], isHot(row, hot) ? "HOT" : undefined]),
    tab: project, id: rowId(row.key), title,
  })), [hot, project, rows]);
  useSearchEntries(entries);
  return (
    <section className="project-prs" data-section={`${project}-prs`}>
      <h3 className="kicker">{HEADING} <span className="n">{rows.length}</span></h3>
      {rows.length === 0 ? <p className="empty">Nothing here.</p> : (
        <div className="payroll-wrap">
          <table className="payroll-table milestone-table">
            <thead>
              <tr>
                {["PR", "Author", "CI", "Review", "Updated"].map((label) => <th key={label} scope="col">{label}</th>)}
              </tr>
            </thead>
            <tbody>
              {rows.map(({ row, title, author, reference, ticket, ci }) => {
                const pr = row.feed;
                const key = linkKey(row.item.link);
                const href = githubUrl(row.item.link?.trim()) || githubUrl(key);
                const reviewers = pr?.reviewers ?? [];
                return (
                  <tr key={row.key} data-project-pr={key} data-search-id={rowId(row.key)}>
                    <th scope="row">
                      {href ? <a href={href} target="_blank" rel="noopener">{title}</a> : title}
                      {isHot(row, hot) && <span className="hot-badge">HOT</span>}
                      <div className="payroll-id">
                        {reference}
                        {ticket && <> · <a href={ticket.url} target="_blank" rel="noopener">{ticket.id}</a></>}
                      </div>
                    </th>
                    <td>{author || "—"}</td>
                    <td>{pr ? <span className={`chip ci-chip ci-${pr.ci}`}>{ci}</span> : "—"}</td>
                    <td>
                      {reviewers.slice(0, 2).map((reviewer) => <div key={reviewer.login}>{reviewerLine(reviewer)}</div>)}
                      {reviewers.length > 2 && <div>+{reviewers.length - 2} more</div>}
                      {!reviewers.length && (pr?.review_decision?.toLowerCase().replace(/_/g, " ") || "—")}
                    </td>
                    <td>{pr?.updated_at ? <time dateTime={pr.updated_at}>{etTime(pr.updated_at)}</time> : "—"}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
