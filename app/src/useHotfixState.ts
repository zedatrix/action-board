import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { HOTFIX_STATE_ROUTE, type HotfixClearAction, type HotfixStateKeys } from "./hotfixStateApi";

function isState(value: unknown): value is HotfixStateKeys {
  if (!value || typeof value !== "object") return false;
  const { done, dismissed } = value as Partial<HotfixStateKeys>;
  return [done, dismissed].every((keys) => Array.isArray(keys) && keys.every((key) => typeof key === "string"));
}

export function useHotfixState() {
  const [cleared, setCleared] = useState<ReadonlySet<string>>(() => new Set());
  const [pending, setPending] = useState<ReadonlySet<string>>(() => new Set());
  const [error, setError] = useState("");
  const revision = useRef(0);

  const reads = useRef(0);

  const refresh = useCallback(async () => {
    const read = ++reads.current;
    const seen = revision.current;
    try {
      const res = await fetch(HOTFIX_STATE_ROUTE, { cache: "no-store" });
      const body: unknown = res.ok ? await res.json() : null;
      if (read === reads.current && seen === revision.current && isState(body)) {
        setCleared(new Set([...body.done, ...body.dismissed]));
      }
    } catch {
      // Keep the last state until the next feed event.
    }
  }, []);

  useEffect(() => {
    void refresh();
    return () => { reads.current++; };
  }, [refresh]);

  async function clear(key: string, action: HotfixClearAction) {
    setError("");
    setPending((current) => new Set(current).add(key));
    try {
      const res = await fetch(HOTFIX_STATE_ROUTE, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ key, action }),
      });
      const body = res.ok ? await res.json() : null;
      if (body?.ok !== true || !isState(body)) throw new Error("Could not save");
      revision.current++;
      // Concurrent responses can arrive out of order. Each write confirms its own key.
      if (body.done.includes(key) || body.dismissed.includes(key)) {
        setCleared((current) => new Set(current).add(key));
      }
    } catch {
      setError(`Could not mark ${key} ${action === "done" ? "done" : "dismissed"}. Try again.`);
    } finally {
      setPending((current) => {
        const next = new Set(current);
        next.delete(key);
        return next;
      });
    }
  }

  const hidden = useMemo(() => new Set([...cleared, ...pending]), [cleared, pending]);
  return { hidden, error, clear, refresh };
}
