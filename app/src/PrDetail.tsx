import { githubUrl, type PrFeedItem } from "./feedTypes";
import { PR_REVIEW_STATES, reviewerLine } from "./prFeed";

// GitHub text is escaped by React. The thread list is modeled on LiveLists.tsx in Ari Bennett's agent-board (MIT).
export function PrDetail({ pr, id }: { pr: PrFeedItem; id: string }) {
  const reviewers = [...pr.reviewers].sort((a, b) => PR_REVIEW_STATES[a.state].order - PR_REVIEW_STATES[b.state].order);
  const showThreads = pr.unresolved_count > 0 || pr.unresolved_more;
  const more = pr.unresolved_count - pr.unresolved.length;
  return (
    <div className="pr-detail" id={id}>
      {reviewers.length > 0 && (
        <>
          <h4>Reviewers</h4>
          <ul className="pr-reviewers">
            {reviewers.map((r) => <li key={r.login}>{reviewerLine(r)}</li>)}
          </ul>
        </>
      )}
      {showThreads && (
        <>
          <h4>
            Open threads{" "}
            <span className="n">
              {pr.unresolved_count}
              {pr.unresolved_more ? "+" : ""}
            </span>
          </h4>
          <ul className="pr-threads">
            {pr.unresolved.map((t, i) => {
              const url = githubUrl(t.url);
              return (
                <li key={i}>
                  <p className="pr-thread-head">
                    <b>{t.author || "someone"}</b> on <code>{t.path || "the PR"}</code>
                    {url && (
                      <>
                        {" · "}
                        <a href={url} target="_blank" rel="noopener noreferrer">
                          View on GitHub
                        </a>
                      </>
                    )}
                  </p>
                  <p className="pr-text">{t.body}</p>
                </li>
              );
            })}
          </ul>
          {more > 0 && <p className="pr-empty">{more} more on GitHub.</p>}
        </>
      )}
      {reviewers.length === 0 && !showThreads && <p className="pr-empty">No human reviews or open threads.</p>}
    </div>
  );
}
