import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import App from "./App";
import { ProjectTab } from "./ProjectTab";
import { project } from "./data/project";
import { buildIndex, isSearchHotkey, type SearchEntry, type SearchLocation, type TabId } from "./search";
import { SearchBox } from "./SearchBox";
import { SearchContext } from "./searchContext";
import { isEditableTarget, tabIndexForKey } from "./tabKeys";

declare global {
  interface Window {
    // For the desktop app's Go menu (desktop/main.js): the tab labels in order, and select by index.
    actionBoardSearch?: () => void;
    actionBoardTabs?: { labels(): string[]; select(i: number): boolean };
  }
}

const TABS: { id: TabId; label: string }[] = [
  { id: "board", label: "Board" },
  { id: "prs", label: "PRs" },
  { id: "project", get label() { return project.title; } },
];

// #prs opens the PRs tab and #project the project tab; no hash (or any other) is the Board.
const fromHash = (): TabId => TABS.find((t) => t.id !== "board" && window.location.hash === `#${t.id}`)?.id ?? "board";

// The page: a tab bar, then the Board (App), the PRs tab or the project tab. The Board stays mounted
// while hidden, so open composers, typed text and the live feed survive a switch. App also fills the PRs
// panel (see App), so PR entries share the Board's live feed and composers.
export default function Tabs() {
  const [tab, setTab] = useState<TabId>(fromHash);
  const [prsPanel, setPrsPanel] = useState<HTMLDivElement | null>(null);
  const buttons = useRef<Partial<Record<TabId, HTMLButtonElement | null>>>({});
  const [searchOpen, setSearchOpen] = useState(false);
  const [target, setTarget] = useState<SearchLocation | null>(null);
  const [sources, setSources] = useState<SearchEntry[][]>([]);
  const previousFocus = useRef<HTMLElement | null>(null);
  const register = useCallback((entries: SearchEntry[]) => {
    setSources((all) => [...all, entries]);
    return () => setSources((all) => all.filter((source) => source !== entries));
  }, []);
  const labels = Object.fromEntries(TABS.map(({ id, label }) => [id, label])) as Record<TabId, string>;
  const index = useMemo(() => buildIndex(sources.flat()), [sources]);
  const searchContext = useMemo(() => ({ register, target }), [register, target]);

  useEffect(() => {
    const onHash = () => setTab(fromHash());
    window.addEventListener("hashchange", onHash);
    return () => window.removeEventListener("hashchange", onHash);
  }, []);

  const select = useCallback((next: TabId, focus = false) => {
    setTab(next);
    const { pathname, search } = window.location;
    window.history.replaceState(window.history.state, "", next === "board" ? pathname + search : `#${next}`);
    if (focus) buttons.current[next]?.focus();
  }, []);

  const openSearch = useCallback(() => {
    if (previousFocus.current) {
      document.querySelector<HTMLElement>(".board-search input")?.focus();
      return;
    }
    previousFocus.current = document.activeElement instanceof HTMLElement ? document.activeElement : document.body;
    setSearchOpen(true);
  }, []);

  const closeSearch = useCallback(() => {
    const previous = previousFocus.current;
    previousFocus.current = null;
    setSearchOpen(false);
    const currentTab = buttons.current[tab];
    const focus = previous?.isConnected && previous !== document.body && !previous.closest("[hidden]") ? previous : currentTab;
    focus?.focus({ preventScroll: true });
  }, [tab]);

  useEffect(() => {
    const mac = /Mac|iPhone|iPad|iPod/i.test(navigator.platform);
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.defaultPrevented || e.isComposing) return;
      if (isSearchHotkey(e, mac)) {
        e.preventDefault();
        openSearch();
      } else if (e.key === "Escape" && previousFocus.current) {
        e.preventDefault();
        e.stopPropagation();
        closeSearch();
      }
    };
    window.actionBoardSearch = openSearch;
    window.addEventListener("keydown", onKey, true);
    return () => {
      delete window.actionBoardSearch;
      window.removeEventListener("keydown", onKey, true);
    };
  }, [closeSearch, openSearch]);

  const jumpTo = (result: SearchLocation) => {
    previousFocus.current = null;
    setSearchOpen(false);
    select(result.tab);
    setTarget({ ...result });
  };

  useEffect(() => {
    if (!target) return;
    let item: HTMLElement | undefined;
    let timer: number | undefined;
    // Give the selected view time to reveal items inside collapsed sections.
    const frame = window.requestAnimationFrame(() => {
      const panel = document.getElementById(`panel-${target.tab}`);
      item = Array.from(panel?.querySelectorAll<HTMLElement>("[data-search-id]") ?? [])
        .find((element) => element.dataset.searchId === target.id);
      if (!item) {
        buttons.current[target.tab]?.focus();
        return;
      }
      for (let parent = item.parentElement; parent && parent !== panel; parent = parent.parentElement) {
        if (parent instanceof HTMLDetailsElement) parent.open = true;
      }
      item.tabIndex = -1;
      item.focus({ preventScroll: true });
      item.scrollIntoView?.({ block: "center" });
      item.classList.add("search-highlight");
      timer = window.setTimeout(() => item?.classList.remove("search-highlight"), 2200);
    });
    return () => {
      window.cancelAnimationFrame(frame);
      window.clearTimeout(timer);
      item?.classList.remove("search-highlight");
    };
  }, [target]);

  // Cmd-1..9 open the tabs in TABS order (Cmd-1 is the first tab), except while typing in a field.
  // The desktop app's Go menu calls window.actionBoardTabs.select, which refuses the same way.
  useEffect(() => {
    const typing = (target: EventTarget | null) => isEditableTarget(target) || isEditableTarget(document.activeElement);
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.defaultPrevented || typing(e.target)) return;
      const i = tabIndexForKey(e, TABS.length);
      if (i === null) return;
      e.preventDefault();
      select(TABS[i].id);
    };
    window.addEventListener("keydown", onKey);
    window.actionBoardTabs = {
      labels: () => TABS.map((t) => t.label),
      select: (i) => {
        if (!Number.isInteger(i) || i < 0 || i >= TABS.length || typing(null)) return false;
        select(TABS[i].id);
        return true;
      },
    };
    return () => {
      window.removeEventListener("keydown", onKey);
      delete window.actionBoardTabs;
    };
  }, [select]);

  // Arrow keys, Home and End move between tabs (and select), per the WAI-ARIA tabs pattern.
  const onKeyDown = (e: KeyboardEvent) => {
    const i = TABS.findIndex((t) => t.id === tab);
    const to = { ArrowRight: i + 1, ArrowLeft: i - 1, Home: 0, End: TABS.length - 1 }[e.key];
    if (to === undefined) return;
    e.preventDefault();
    select(TABS[(to + TABS.length) % TABS.length].id, true);
  };

  return (
    <SearchContext.Provider value={searchContext}>
      <div className="tabs" role="tablist" aria-label="Views" onKeyDown={onKeyDown}>
        {TABS.map((t) => (
          <button
            key={t.id}
            ref={(el) => {
              buttons.current[t.id] = el;
            }}
            type="button"
            role="tab"
            id={`tab-${t.id}`}
            className="tab"
            aria-selected={tab === t.id}
            aria-controls={`panel-${t.id}`}
            tabIndex={tab === t.id ? 0 : -1}
            onClick={() => select(t.id)}
          >
            {t.label}
          </button>
        ))}
      </div>
      <div role="tabpanel" id="panel-board" className="tabpanel" aria-labelledby="tab-board" hidden={tab !== "board"}>
        <App prsPanel={prsPanel} />
      </div>
      <div ref={setPrsPanel} role="tabpanel" id="panel-prs" className="tabpanel" aria-labelledby="tab-prs" hidden={tab !== "prs"} />
      <div role="tabpanel" id="panel-project" className="tabpanel" aria-labelledby="tab-project" hidden={tab !== "project"}>
        <ProjectTab />
      </div>
      {searchOpen && <SearchBox index={index} labels={labels} onClose={closeSearch} onSelect={jumpTo} />}
    </SearchContext.Provider>
  );
}
