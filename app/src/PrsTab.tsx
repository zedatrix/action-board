import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from "react";
import { ASSISTANT_NAME } from "./config";
import type { Board } from "./data/types";
import { githubUrl, type PrFeed } from "./feedTypes";
import { HotFlame, markOf, markText, useHotToggles } from "./HotFlame";
import { glanceItem, type BoardItem, type GlanceSection } from "./messages";
import { PrChips } from "./PrChips";
import { PrDetail } from "./PrDetail";
import { feedByLink, lastUpdatedText, linkKey } from "./prFeed";
import { GITHUB_PULL_URL } from "./prRepos";
import { PR_ORIGIN_LABEL, PR_SECTIONS, isHot, otherRepoOf, prSections, type HotMap, type PrRow, type PrSection } from "./prs";
import { ADDITIONAL_PRS, additionalPrEntry, prEntry, searchId, ticketEntry } from "./search";
import { useSearchEntries, useSearchTarget } from "./searchContext";
import { useFeedRefresh, usePrFeed } from "./usePrFeed";

export type RenderMessage = (item: BoardItem) => ReactNode;

// Panel order on the tab: the two-column grid fills row by row, so Hotfixes | Non-project PRs sit on top and
// Project PRs | Tickets with no PR yet below; Review requests, then Other repos, each span the full width after them.
const TOP_PANELS: PrSection[] = ["hotfix", "other", "project"];
const WIDE_PANELS: PrSection[] = ["review_requests", "other_repos"];

type Props = {
  glance: Board["glance"];
  hot?: HotMap;
  renderMessage: RenderMessage;
  messageStatus?: (item: BoardItem) => string | undefined;
};

export function PrsTab({ glance, hot, renderMessage, messageStatus }: Props) {
  const feed = usePrFeed();
  const ref = useRef<HTMLElement>(null);
  useFeedRefresh(useShown(ref));
  const byLink = useMemo(() => feedByLink(feed), [feed]);
  const toggles = useHotToggles(hot);
  const login = feed.github.login ?? undefined;
  const { hot: currentHot, error: hotError } = toggles;
  const panels = useMemo(() => {
    const sections = prSections(glance, byLink, currentHot, login);
    return new Map(PR_SECTIONS.map(({ key, label }) => [key, {
      label,
      entries: keyed(sections[key]).map((row) => ({ ...row, searchKey: `${key}:${row.key}` })),
    }]));
  }, [glance, byLink, currentHot, login]);
  const tickets = useMemo(() => keyed(glance.tickets.map((item) => ({ origin: "tickets" as const, item }))), [glance.tickets]);
  const additional = useMemo(() => {
    const listed = new Set([...glance.waiting, ...(glance.others ?? [])].map((item) => linkKey(item.link)));
    return [...byLink].filter(([key]) => !listed.has(key));
  }, [byLink, glance]);
  const entries = useMemo(() => [
    ...[...panels.values()].flatMap(({ label, entries }) => entries.map(({ searchKey, row, ref }) => {
      const mark = markOf(row.item, currentHot);
      return prEntry(searchKey, label, row, [
        PR_ORIGIN_LABEL[row.origin], isHot(row, currentHot) ? "HOT" : undefined,
        mark && markText(mark), hotError(row.item.link), row.origin === "waiting" && !row.feed ? login : undefined,
        `Message ${ASSISTANT_NAME}`, messageStatus?.(ref),
      ]);
    })),
    ...tickets.map(({ key, row, ref }) => ticketEntry(key, row.item, [`Message ${ASSISTANT_NAME}`, messageStatus?.(ref)])),
    ...additional.map(([key, pr]) => additionalPrEntry(key, pr)),
  ], [additional, currentHot, hotError, login, messageStatus, panels, tickets]);
  useSearchEntries(entries);
  const total = [...panels.values()].reduce((count, { entries }) => count + entries.length, 0);
  const [open, setOpen] = useState<ReadonlySet<string>>(() => new Set());
  const [additionalOpen, setAdditionalOpen] = useState(false);
  const target = useSearchTarget();
  const searchLink = target?.tab === "prs"
    ? [...panels.values()].flatMap(({ entries }) => entries).find(({ searchKey }) => searchId("pr", searchKey) === target.id)?.row.feed?.link
      ?? additional.find(([key]) => searchId("feed-pr", key) === target.id)?.[0]
    : undefined;
  useLayoutEffect(() => {
    if (target?.tab !== "prs") return;
    if (target.section === ADDITIONAL_PRS) setAdditionalOpen(true);
    const link = linkKey(searchLink);
    if (link) setOpen((current) => current.has(link) ? current : new Set([...current, link]));
  }, [target, searchLink]);
  // Keep expanded details keyed by link across live updates.
  const toggle = useCallback((key: string) => {
    setOpen((s) => {
      const next = new Set(s);
      if (!next.delete(key)) next.add(key);
      return next;
    });
  }, []);
  const prPanel = (key: PrSection, wide = false) => {
    const { label, entries } = panels.get(key)!;
    return (
      <Panel key={key} title={label} count={entries.length} section={key} wide={wide}>
        {entries.map(({ key: rowKey, searchKey, row, ref }) => (
          <PrRowItem key={rowKey} anchor={searchId("pr", searchKey)} row={row} item={ref}
            message={renderMessage} open={open} onToggle={toggle} hot={toggles} />
        ))}
      </Panel>
    );
  };
  return (
    <main className="prs" ref={ref}>
      <h2 className="kicker">
        PRs <span className="n">{total}</span>
      </h2>
      <div className="prs-grid">
        {TOP_PANELS.map((p) => prPanel(p))}
        <Panel title="Tickets with no PR yet" count={glance.tickets.length} section="tickets">
          {tickets.map(({ key, row: { item: t }, ref }) => (
            <Row key={key} anchor={searchId("ticket", key)} item={ref} link={t.link} message={renderMessage}>
              <span className="title">
                <span className="tid">{t.id}</span>
                {t.title}
              </span>
              <span className={/review/i.test(t.status) ? "status review" : "status"}>{t.status}</span>
            </Row>
          ))}
        </Panel>
        {WIDE_PANELS.map((p) => prPanel(p, true))}
      </div>
      {additional.length > 0 && (
        <details className="additional-prs" open={additionalOpen} onToggle={(e) => setAdditionalOpen(e.currentTarget.open)}>
          <summary>{ADDITIONAL_PRS} ({additional.length})</summary>
          {additionalOpen && <ul>
            {additional.map(([key, pr]) => (
              <li className="row has-lead" key={key} data-search-id={searchId("feed-pr", key)}>
                <button type="button" className="chev-btn" aria-label="Show details"
                  aria-expanded={open.has(key)} onClick={() => toggle(key)}>
                  <span className="chev" aria-hidden="true" />
                </button>
                <Item link={githubUrl(pr.link) || undefined}>
                  <span className="pr-main"><span className="title">{pr.title}</span><PrChips pr={pr} /></span>
                  <span className="meta">{pr.repo} #{pr.number} · {pr.author}</span>
                </Item>
                {open.has(key) && <PrDetail pr={pr} id={searchId("feed-pr", key)} />}
              </li>
            ))}
          </ul>}
        </details>
      )}
      <FeedStatus feed={feed} />
    </main>
  );
}

// Whether the tab panel holding el is shown (no hidden attribute), followed as Tabs switches tabs. Starts false, so
// a hidden tab never counts as shown; true when el sits in no tab panel.
function useShown(ref: RefObject<HTMLElement>): boolean {
  const [shown, setShown] = useState(false);
  useEffect(() => {
    const panel = ref.current?.closest<HTMLElement>("[role=tabpanel]");
    if (!panel) return setShown(true);
    const read = () => setShown(!panel.hidden);
    read();
    const watch = new MutationObserver(read);
    watch.observe(panel, { attributes: true, attributeFilter: ["hidden"] });
    return () => watch.disconnect();
  }, [ref]);
  return shown;
}

// "Last updated 3:49 PM ET" (when the feed last ran), plus the last fetch's error when there was one (the entries keep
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

function PrRowItem({ anchor, row, item, message, open, onToggle, hot: toggles }: { anchor: string; row: PrRow; item: BoardItem; message: RenderMessage } & Toggle) {
  const pr = row.item;
  const feed = row.feed;
  const key = linkKey(pr.link);
  const canMark = typeof pr.link === "string" && GITHUB_PULL_URL.test(pr.link.trim());
  const expanded = Boolean(feed) && open.has(key);
  const detailId = `pr-detail-${item.item_section}-${key.replace(/[^a-z0-9]+/g, "-")}`;
  const hot = isHot(row, toggles.hot);
  const mark = markOf(pr, toggles.hot);
  const error = toggles.error(pr.link);
  const repo = otherRepoOf(row);
  return (
    <Row
      anchor={anchor}
      item={item}
      link={pr.link}
      message={message}
      hot={hot}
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
          {canMark ? <HotFlame hot={hot} mark={mark} busy={toggles.pending(pr.link)} onToggle={() => void toggles.toggle(pr.link!, !hot)} /> : null}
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
        <span className="origin">{PR_ORIGIN_LABEL[row.origin]}</span>
      </span>
      <span className="meta">{row.origin === "others" ? `${row.item.author} · ${row.item.who}` : row.item.who}</span>
    </Row>
  );
}

function Item({ link, children }: { link?: string; children: ReactNode }) {
  if (!link) return <div className="item">{children}</div>;
  return (
    <a className="item" href={link} target="_blank" rel="noopener noreferrer">
      {children}
    </a>
  );
}

// wide: the panel spans both grid columns.
function Panel({ title, count, section, wide, children }: { title: string; count: number; section: string; wide?: boolean; children: ReactNode }) {
  return (
    <section className={wide ? "panel panel-wide" : "panel"} data-section={section}>
      <h3>
        {title} <span className="n">{count}</span>
      </h3>
      {count === 0 ? <p className="panel-empty">Nothing here.</p> : <ul>{children}</ul>}
    </section>
  );
}

type Origin = { origin: GlanceSection; item: Parameters<typeof glanceItem>[1] };

// React keys from the origin list and item_id, so entries (and their composers) follow the item, not its position.
// A repeated key within one section gets a suffix to keep keys unique.
function keyed<R extends Origin>(entries: R[]): { key: string; row: R; ref: BoardItem }[] {
  const seen = new Map<string, number>();
  return entries.map((row) => {
    const ref = glanceItem(row.origin, row.item);
    const base = `${row.origin}|${ref.item_id}`;
    const n = seen.get(base) ?? 0;
    seen.set(base, n + 1);
    return { key: n ? `${base}#${n}` : base, row, ref };
  });
}

type RowProps = { anchor: string; item: BoardItem; link?: string; message: RenderMessage; hot?: boolean; lead?: ReactNode; after?: ReactNode; children: ReactNode };

// lead (the chevron and HOT flame) sits before the link, outside it, so it never opens the PR; after (the details) spans the row.
function Row({ anchor, item, link, message, hot, lead, after, children }: RowProps) {
  const cls = ["row", hot && "hot", lead && "has-lead"].filter(Boolean).join(" ");
  return (
    <li className={cls} data-search-id={anchor} data-item-id={item.item_id} data-item-section={item.item_section}>
      {lead}
      <Item link={link}>{children}</Item>
      {message(item)}
      {after}
    </li>
  );
}
