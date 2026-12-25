import { useCallback, useEffect, useLayoutEffect, useMemo, useState, type ReactNode } from "react";
import type { Board } from "./data/types";
import { githubUrl, type PrFeed, type PrFeedItem } from "./feedTypes";
import { HotfixActions, HotfixTable, hotfixTicketEntry } from "./HotfixTable";
import { parseHotfixPrUrl } from "./hotfixKeys.mjs";
import type { useHotfixState } from "./useHotfixState";
import { HotFlame, markOf, markText, useHotToggles } from "./HotFlame";
import { PrChips } from "./PrChips";
import { PrDetail } from "./PrDetail";
import { feedByLink, isHotfixReady, lastUpdatedText, linkKey, normalizeHotfixTickets, prNumberLabel } from "./prFeed";
import { prMessageItem, type RenderPrMessage } from "./prMessages";
import { DEFAULT_LOGIN, PR_ORIGIN_LABEL, PR_SECTIONS, isHot, otherRepoOf, prSections, type HotMap, type PrPanelSection, type PrRow } from "./prs";
import { ADDITIONAL_PRS, additionalPrEntry, prEntry, searchId, ticketEntry } from "./search";
import { useSearchEntries, useSearchTarget } from "./searchContext";
import { useSharedPrFeed } from "./PrFeedContext";
import { isProjectPr, loadedProjects } from "./projectPrs";
import { lastPrView, PR_VIEW_GROUPS, prViewForSection, prViewFromHash, prViewHash, rememberPrView, type PrView } from "./prsViews";
import { needsEthan, sortTier3 } from "./tier3";
import { Tier3Table, tier3Entry } from "./Tier3Table";

type Props = {
  glance: Board["glance"];
  hot?: HotMap;
  renderMessage?: RenderPrMessage;
};

const TICKETS_SECTION = "Tickets with no PR yet";

export function PrsTab({ glance, hot, renderMessage }: Props) {
  const { feed, hotfixState } = useSharedPrFeed();
  const hidden = hotfixState.hidden;
  const grouped = useMemo(() => normalizeHotfixTickets(feed.hotfix_tickets)
    .map((ticket) => ({ ticket, ready: isHotfixReady(ticket), open: ticket.prs.some((pr) => pr.state === "OPEN") }))
    .sort((a, b) => Number(b.ready) - Number(a.ready) || Number(b.open) - Number(a.open) ||
      b.ticket.id.localeCompare(a.ticket.id, undefined, { numeric: true })), [feed.hotfix_tickets]);
  const ticketPrLinks = useMemo(() => new Set(grouped.flatMap(({ ticket }) => ticket.prs.map((pr) => linkKey(pr.link)))), [grouped]);
  const hotfixTickets = useMemo(() => grouped.filter(({ ticket }) => !hidden.has(ticket.id))
    .map(({ ticket }) => ticket), [grouped, hidden]);
  const byLink = useMemo(() => feedByLink(feed), [feed]);
  const toggles = useHotToggles(hot);
  const login = feed.github?.login || DEFAULT_LOGIN;
  const { hot: currentHot, error: hotError } = toggles;
  const { panels, listed } = useMemo(() => {
    const projects = loadedProjects();
    const sections = prSections(glance, undefined, byLink, currentHot, login, feed.closed_hotfix_pins, ticketPrLinks);
    sections.hotfix = sections.hotfix.filter(({ item }) => parseHotfixPrUrl(item.link));
    const listed = new Set(Object.values(sections).flatMap((rows) => rows.map(({ item }) => linkKey(item.link))));
    const panels = new Map(PR_SECTIONS.map(({ key, label }) => [key, {
      label,
      rows: keyed(sections[key].filter((row) => key === "hotfix" || !isProjectPr(row, projects))).map(({ key: rowKey, row }) => ({ key: rowKey, row, searchKey: `${key}:${rowKey}` })),
    }]));
    return { panels, listed };
  }, [glance, byLink, currentHot, login, feed.closed_hotfix_pins, ticketPrLinks]);
  const orphans = useMemo(() => panels.get("hotfix")!.rows.filter(({ row }) => !hidden.has(linkKey(row.item.link))),
    [panels, hidden]);
  const tickets = useMemo(() => keyed(glance.tickets.map((item) => ({ origin: "tickets" as const, item }))), [glance.tickets]);
  const additional = useMemo(() => {
    const projects = loadedProjects();
    const closed = new Set((feed.closed_hotfix_pins ?? []).map(linkKey));
    return [...byLink].filter(([key, pr]) => !pr.merged_hotfix && pr.state !== "MERGED" && pr.state !== "CLOSED" && pr.involves !== false
      && !listed.has(key) && !closed.has(key) && !ticketPrLinks.has(key) && !isProjectPr(pr, projects));
  }, [byLink, feed.closed_hotfix_pins, listed, ticketPrLinks]);
  const tier3 = useMemo(() => sortTier3((feed.tier3_reviews ?? []).filter(needsEthan)), [feed.tier3_reviews]);
  const entries = useMemo(() => [
    ...tier3.map(tier3Entry),
    ...hotfixTickets.map(hotfixTicketEntry),
    ...[...panels].flatMap(([key, { label, rows }]) => (key === "hotfix" ? orphans : rows).map(({ searchKey, row }) => {
      const mark = markOf(row.item, currentHot);
      return prEntry(searchKey, label, row, [
        key === "hotfix" ? "No Linear ticket" : row.origin !== "hotfix" ? PR_ORIGIN_LABEL[row.origin] : undefined,
        isHot(row, currentHot) ? "HOT" : undefined,
        mark && markText(mark), hotError(row.item.link), row.origin === "waiting" && !row.feed ? login : undefined,
      ]);
    })),
    ...tickets.map(({ key, row }) => ticketEntry(key, row.item)),
    ...additional.map(([key, pr]) => additionalPrEntry(key, pr)),
  ], [additional, currentHot, hotError, hotfixTickets, login, orphans, panels, tickets, tier3]);
  useSearchEntries(entries);
  const total = [...panels].reduce((count, [key, { rows }]) => count + (key === "hotfix" ? 0 : rows.length), hotfixTickets.length + orphans.length + additional.length);
  // Open details by linkKey, so they stay open through live updates and a move to another section.
  const [open, setOpen] = useState<ReadonlySet<string>>(() => new Set());
  const [view, setView] = useState(() => prViewFromHash(window.location.hash) ?? lastPrView());
  useLayoutEffect(() => {
    rememberPrView(view);
  }, [view]);
  useEffect(() => {
    const onHash = () => {
      const next = prViewFromHash(window.location.hash);
      if (next) setView(next);
    };
    window.addEventListener("hashchange", onHash);
    return () => window.removeEventListener("hashchange", onHash);
  }, []);
  const selectView = useCallback((next: PrView) => {
    setView(next);
    window.history.replaceState(window.history.state, "", prViewHash(next));
  }, []);
  const target = useSearchTarget();
  const searchLink = target?.tab === "prs"
    ? [...panels.values()].flatMap(({ rows }) => rows).find(({ searchKey }) => searchId("pr", searchKey) === target.id)?.row.feed?.link
      ?? additional.find(([key]) => searchId("feed-pr", key) === target.id)?.[0]
    : undefined;
  useLayoutEffect(() => {
    const next = target?.tab === "prs" && prViewForSection(target.section);
    if (next) selectView(next);
  }, [target, selectView]);
  useLayoutEffect(() => {
    const link = linkKey(searchLink);
    if (link) setOpen((current) => current.has(link) ? current : new Set([...current, link]));
  }, [target, searchLink]);
  const toggle = useCallback((key: string) => {
    setOpen((s) => {
      const next = new Set(s);
      if (!next.delete(key)) next.add(key);
      return next;
    });
  }, []);
  const prPanel = (key: PrPanelSection) => {
    const { label, rows } = panels.get(key)!;
    return (
      <Panel title={label} count={rows.length} section={key}>
        {rows.map(({ key: rowKey, searchKey, row }) => (
          <PrRowItem key={rowKey} anchor={searchId("pr", searchKey)} row={row} login={login}
            open={open} onToggle={toggle} hot={toggles} viewLabel={label} renderMessage={renderMessage} />
        ))}
      </Panel>
    );
  };
  const counts: Record<PrView, number> = {
    tier3: tier3.length,
    hotfixes: hotfixTickets.length + orphans.length,
    "review-requests": panels.get("review_requests")!.rows.length,
    "non-payroll": panels.get("other")!.rows.length,
    tickets: tickets.length,
    "other-repos": panels.get("other_repos")!.rows.length,
    additional: additional.length,
  };
  return (
    <main className="prs">
      <h2 className="kicker">
        PRs <span className="n">{total}</span>
      </h2>
      <nav className="prs-nav" aria-label="PR views">
        {PR_VIEW_GROUPS.map(({ label, views }) => (
          <div className="prs-nav-group" role="group" aria-label={label} key={label}>
            <span aria-hidden="true">{label}</span>
            <div className="prs-nav-buttons">
              {views.map(({ key, label }) => (
                <button key={key} type="button" aria-current={view === key ? "page" : undefined}
                  aria-controls={`pr-view-${key}`} onClick={() => selectView(key)}>
                  {label} <span className="n">{counts[key]}</span>
                </button>
              ))}
            </div>
          </div>
        ))}
      </nav>
      <div id="pr-view-tier3" hidden={view !== "tier3"}>
        <Tier3Table rows={tier3} hiddenCount={(feed.tier3_reviews?.length ?? 0) - tier3.length}
          loaded={feed.tier3_reviews !== undefined} error={feed.tier3_error} renderMessage={renderMessage} />
      </div>
      <div id="pr-view-hotfixes" hidden={view !== "hotfixes"}>
        <HotfixTable tickets={hotfixTickets} error={hotfixState.error} clear={hotfixState.clear}
          byLink={byLink} renderMessage={renderMessage}
          orphans={orphans.map(({ key, searchKey, row }) => (
            <PrRowItem key={key} anchor={searchId("pr", searchKey)} row={row} login={login}
              open={open} onToggle={toggle} hot={toggles} clear={hotfixState.clear}
              viewLabel={panels.get("hotfix")!.label} renderMessage={renderMessage} />
          ))} />
      </div>
      <div id="pr-view-review-requests" hidden={view !== "review-requests"}>{prPanel("review_requests")}</div>
      <div id="pr-view-non-payroll" hidden={view !== "non-payroll"}>{prPanel("other")}</div>
      <div id="pr-view-tickets" hidden={view !== "tickets"}>
        <Panel title={TICKETS_SECTION} count={glance.tickets.length} section="tickets">
          {tickets.map(({ key, row: { item: t } }) => (
            <Row key={key} anchor={searchId("ticket", key)} link={t.link} message={renderMessage?.({
              item_section: "ticket",
              item_id: t.id,
              item_title: `${t.id}: ${t.title}`,
              item_link: t.link,
              item_status: t.status,
              item_context: `View: ${TICKETS_SECTION}. ${t.id} "${t.title}"`,
            })}>
              <span className="title">
                <span className="tid">{t.id}</span>
                {t.title}
              </span>
              <span className={/review/i.test(t.status) ? "status review" : "status"}>{t.status}</span>
            </Row>
          ))}
        </Panel>
      </div>
      <div id="pr-view-other-repos" hidden={view !== "other-repos"}>{prPanel("other_repos")}</div>
      <div id="pr-view-additional" hidden={view !== "additional"}>
        <Panel title={ADDITIONAL_PRS} count={additional.length} section="additional">
          {additional.map(([key, pr]) => {
            const link = githubUrl(pr.link) || undefined;
            const anchor = searchId("feed-pr", key);
            return (
              <Row key={key} anchor={anchor} link={link}
                prNumber={<PrNumberCell link={link} feed={pr} />}
                message={renderMessage?.(prMessageItem(pr, ADDITIONAL_PRS))}
                after={open.has(key) && <PrDetail pr={pr} id={anchor} />}>
                <span className="pr-main"><span className="title">{pr.title}</span><PrChips pr={pr} /></span>
                <span className="meta">{pr.author}</span>
              </Row>
            );
          })}
        </Panel>
      </div>
      <FeedStatus feed={feed} />
    </main>
  );
}

// "Last updated 3:49 PM ET" (when the feed last ran), plus the last fetch's error when there was one (the rows keep
// the last good data meanwhile).
function FeedStatus({ feed }: { feed: PrFeed }) {
  const at = feed.fetched_at;
  const error = typeof feed.github?.error === "string" && feed.github.error.trim() ? feed.github.error.trim() : null;
  return (
    <footer className="pr-feed-status">
      <p>{at ? <time dateTime={at}>{lastUpdatedText(at)}</time> : "PR details from GitHub: not loaded yet"}</p>
      {error && (
        <p className="pr-feed-error" role="status">
          GitHub feed error: {error}, showing last good data
        </p>
      )}
    </footer>
  );
}

type Toggle = { open: ReadonlySet<string>; onToggle: (key: string) => void; hot: ReturnType<typeof useHotToggles> };

function PrRowItem({ anchor, row, login, open, onToggle, hot: toggles, clear, viewLabel, renderMessage }: {
  anchor: string; row: PrRow; login: string; clear?: ReturnType<typeof useHotfixState>["clear"];
  viewLabel: string; renderMessage?: RenderPrMessage;
} & Toggle) {
  const pr = row.item;
  const feed = row.feed;
  const key = linkKey(pr.link);
  const expanded = Boolean(feed) && open.has(key);
  const detailId = `pr-detail-${row.origin}-${key.replace(/[^a-z0-9]+/g, "-")}`;
  const hot = isHot(row, toggles.hot);
  const mark = markOf(pr, toggles.hot);
  const error = toggles.error(pr.link);
  const repo = otherRepoOf(row);
  const boardAuthor = row.origin === "others" ? row.item.author : undefined;
  const author = clear ? feed?.author || boardAuthor || login : boardAuthor;
  const base = feed?.base?.trim() || (typeof pr.base === "string" ? pr.base.trim() : "");
  return (
    <Row
      orphanKey={clear ? key : undefined}
      anchor={anchor}
      link={clear ? pr.link?.trim() : pr.link}
      hot={hot}
      prNumber={<PrNumberCell link={pr.link} feed={feed} />}
      message={renderMessage?.(prMessageItem({
        ...feed,
        title: pr.title,
        link: pr.link,
        author: feed?.author || author,
        state: feed?.state ?? (clear ? "OPEN" : undefined),
      }, viewLabel))}
      orphanDetails={clear && <div className="hotfix-orphan-details">
        <div className="hotfix-orphan-meta">
          <span className="hotfix-chip target-branch" title="Target branch">{base || "—"}</span>
          <span className="hotfix-chip hotfix-open">open</span>
          <span className="hotfix-muted">No Linear ticket</span>
        </div>
        <HotfixActions rowKey={key} label={pr.title} clear={clear} />
      </div>}
      lead={
        <span className="row-lead">
          {feed && (
            <button
              type="button"
              className="chev-btn"
              aria-expanded={expanded}
              aria-controls={expanded ? detailId : undefined}
              aria-label="Show details"
              onClick={() => onToggle(key)}
            >
              <span className="chev" aria-hidden="true" />
            </button>
          )}
          {pr.link && key ? <HotFlame hot={hot} mark={mark} busy={toggles.pending(pr.link)} onToggle={() => void toggles.toggle(pr.link!, !hot)} /> : null}
        </span>
      }
      after={feed && expanded && <PrDetail pr={feed} id={detailId} />}
    >
      <span className="pr-main">
        <span className="pr-line">
          {hot && (
            <span className="hot-badge" title={mark?.hot ? markText(mark) : undefined}>
              HOT
            </span>
          )}
          <span className="title">{pr.title}</span>
          {repo && <span className="repo-chip">{repo}</span>}
        </span>
        {error && (
          <span className="hot-error" role="alert">
            {error}
          </span>
        )}
        {feed && <PrChips pr={feed} />}
        {!clear && row.origin !== "hotfix" && <span className="origin">{PR_ORIGIN_LABEL[row.origin]}</span>}
      </span>
      <span className="meta">{[author, pr.who].filter(Boolean).join(" · ")}</span>
    </Row>
  );
}

function PrNumberCell({ link, feed }: { link?: string; feed?: PrFeedItem }) {
  const label = prNumberLabel(link, feed);
  return label ? (
    <a className="pr-number" href={link?.trim()} target="_blank" rel="noopener noreferrer">{label}</a>
  ) : <span className="pr-number" />;
}

function Item({ link, children }: { link?: string; children: ReactNode }) {
  if (!link) return <div className="item">{children}</div>;
  return (
    <a className="item" href={link} target="_blank" rel="noopener noreferrer">
      {children}
    </a>
  );
}

function Panel({ title, count, section, children }: { title: string; count: number; section: PrPanelSection | "tickets" | "additional"; children: ReactNode }) {
  return (
    <section className="panel" data-section={section}>
      <h3>
        {title} <span className="n">{count}</span>
      </h3>
      {section !== "tickets" && (
        <div className="pr-column-headings">
          <span className="pr-number">PR</span>
        </div>
      )}
      {count === 0 ? <p className="panel-empty">Nothing here.</p> : <ul>{children}</ul>}
    </section>
  );
}

type Origin = { origin: string; item: { title: string; id?: string; link?: string } };

const present = (v: unknown): v is string => typeof v === "string" && v.trim() !== "";

const SLUG_MAX = 80;

// Lowercase, every run of non-alphanumerics becomes "-", no leading or trailing "-", at most SLUG_MAX chars.
function slug(text: string): string {
  const s = text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, SLUG_MAX)
    .replace(/-+$/, "");
  return s || "untitled";
}

// Use the item identity so rows keep their keys when reordered.
// A repeated key within one section gets a suffix to keep keys unique.
function keyed<R extends Origin>(rows: R[]): { key: string; row: R }[] {
  const seen = new Map<string, number>();
  return rows.map((row) => {
    const { origin, item } = row;
    const id = origin === "tickets" && present(item.id) ? item.id : present(item.link) ? item.link : `${origin}:${slug(item.title)}`;
    const base = `${origin}|${id}`;
    const n = seen.get(base) ?? 0;
    seen.set(base, n + 1);
    return { key: n ? `${base}#${n}` : base, row };
  });
}

type RowProps = { anchor: string; link?: string; hot?: boolean; prNumber?: ReactNode; orphanKey?: string; orphanDetails?: ReactNode; lead?: ReactNode; message?: ReactNode; after?: ReactNode; children: ReactNode };

// lead (the chevron and HOT flame) sits before the link, outside it, so it never opens the PR; after (the details) spans the row.
function Row({ anchor, link, hot, prNumber, orphanKey, orphanDetails, lead, message, after, children }: RowProps) {
  const cls = ["row", hot && "hot", lead && "has-lead"].filter(Boolean).join(" ");
  return (
    <li className={cls} data-hotfix-orphan={orphanKey} data-search-id={anchor}>
      {lead}
      <Item link={link}>{children}</Item>
      {prNumber}
      {message}
      {orphanDetails}
      {after}
    </li>
  );
}
