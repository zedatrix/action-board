import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { buildIndex, search, type SearchLocation, type TabId } from "./search";

type Props = {
  index: ReturnType<typeof buildIndex>;
  labels: Record<TabId, string>;
  onClose: () => void;
  onSelect: (target: SearchLocation) => void;
};

export function SearchBox({ index, labels, onClose, onSelect }: Props) {
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState(0);
  const results = useMemo(() => search(index, query), [index, query]);
  const active = Math.min(selected, results.length - 1);
  const input = useRef<HTMLInputElement>(null);
  const activeOption = useRef<HTMLLIElement>(null);
  const listId = useId();

  useEffect(() => input.current?.focus(), []);
  useEffect(() => {
    // scrollIntoView can return a Promise. React expects only a cleanup function or undefined.
    activeOption.current?.scrollIntoView?.({ block: "nearest" });
  }, [active]);

  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.nativeEvent.isComposing || !results.length) return;
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      setSelected((active + (e.key === "ArrowDown" ? 1 : -1) + results.length) % results.length);
    } else if (e.key === "Enter") {
      e.preventDefault();
      onSelect(results[active]);
    }
  };

  return (
    <div className="board-search" role="dialog" aria-label="Search Action Board">
      <div className="board-search-bar">
        <input
          ref={input}
          className="custom-input"
          type="search"
          role="combobox"
          aria-label="Search the board"
          aria-autocomplete="list"
          aria-expanded={results.length > 0}
          aria-controls={listId}
          aria-activedescendant={active >= 0 ? `${listId}-${active}` : undefined}
          placeholder="Search the board"
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            setSelected(0);
          }}
          onKeyDown={onKeyDown}
        />
        <button type="button" className="btn ghost" onClick={onClose}>Close</button>
      </div>
      {query.trim() && <p className="board-search-count" role="status">
        {results.length === 0 ? "No matches" : `${results.length} ${results.length === 1 ? "match" : "matches"}`}
      </p>}
      <ul className="board-search-results" id={listId} role="listbox" aria-label="Search results" hidden={!results.length}>
        {results.map((result, i) => (
          <li
            key={result.id}
            id={`${listId}-${i}`}
            ref={i === active ? activeOption : null}
            role="option"
            data-result-id={result.id}
            aria-selected={i === active}
            onClick={() => onSelect(result)}
          >
            <span className="board-search-location">{labels[result.tab]} · {result.section}</span>
            <strong>{result.title}</strong>
            <span className="board-search-snippet">{result.snippet}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}
