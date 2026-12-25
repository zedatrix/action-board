import { createContext, useContext, useEffect } from "react";
import type { SearchEntry, SearchLocation } from "./search";

export const SearchContext = createContext<{
  register: (entries: SearchEntry[]) => () => void;
  target: SearchLocation | null;
} | null>(null);

// Each view indexes the data it already owns, including items whose details are collapsed.
export function useSearchEntries(entries: SearchEntry[]) {
  const register = useContext(SearchContext)?.register;
  useEffect(() => register?.(entries), [register, entries]);
}

export function useSearchTarget() {
  return useContext(SearchContext)?.target;
}
