import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import { emptyFeed } from "./feedTypes";
import { useHotfixState } from "./useHotfixState";
import { useFeedRefresh, usePrFeed } from "./usePrFeed";

const empty = emptyFeed();
const PrFeedContext = createContext<{ feed: typeof empty; hotfixState: ReturnType<typeof useHotfixState> }>({
  feed: empty,
  hotfixState: { hidden: new Set(), error: "", clear: async () => {}, refresh: async () => {} },
});

export const useSharedPrFeed = () => useContext(PrFeedContext);

export function PrFeedProvider({ prsPanel, payrollPanel, documentsPanel, brachiePanel, children }: {
  prsPanel?: HTMLElement | null;
  payrollPanel?: HTMLElement | null;
  documentsPanel?: HTMLElement | null;
  brachiePanel?: HTMLElement | null;
  children: ReactNode;
}) {
  const hotfixState = useHotfixState();
  const feed = usePrFeed(hotfixState.refresh);
  const [shown, setShown] = useState(false);
  useEffect(() => {
    const panels = [prsPanel, payrollPanel, documentsPanel, brachiePanel];
    const read = () => setShown(panels.some((panel) => panel && !panel.hidden));
    read();
    const watch = new MutationObserver(read);
    for (const panel of panels) {
      if (panel) watch.observe(panel, { attributes: true, attributeFilter: ["hidden"] });
    }
    return () => watch.disconnect();
  }, [prsPanel, payrollPanel, documentsPanel, brachiePanel]);
  useFeedRefresh(shown);
  return <PrFeedContext.Provider value={{ feed, hotfixState }}>{children}</PrFeedContext.Provider>;
}
