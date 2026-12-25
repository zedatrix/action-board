import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { etLabel, fetchHolds, liftHold, refLabel, scopeText, type Hold } from "./holds";
import { bareUrl } from "./linkify";
import type { BoardItem } from "./messages";

export function useHolds(visible: boolean) {
  const [holds, setHolds] = useState<Hold[] | null>(null);
  const [error, setError] = useState("");
  const pending = useRef<AbortController | null>(null);
  const wasVisible = useRef(visible);

  const load = useCallback(async () => {
    if (pending.current) return;
    const request = new AbortController();
    pending.current = request;
    const timeout = window.setTimeout(() => request.abort(), 15_000);
    const finish = () => {
      window.clearTimeout(timeout);
      if (pending.current === request) pending.current = null;
    };
    request.signal.addEventListener("abort", finish, { once: true });
    try {
      const active = await fetchHolds(request.signal);
      if (!request.signal.aborted) {
        setHolds(active);
        setError("");
      }
    } catch (failure) {
      if (!request.signal.aborted) setError(failure instanceof Error ? failure.message : String(failure));
    } finally {
      finish();
    }
  }, []);

  useEffect(() => {
    // Let StrictMode clean up its first effect before it sends a request.
    const start = window.setTimeout(load, 0);
    return () => {
      window.clearTimeout(start);
      pending.current?.abort();
    };
  }, [load]);

  useEffect(() => {
    const opened = visible && !wasVisible.current;
    wasVisible.current = visible;
    if (!visible) return;
    const start = opened ? window.setTimeout(load, 0) : undefined;

    const onFocus = () => void load();
    const onVisible = () => {
      if (document.visibilityState === "visible") void load();
    };
    const timer = window.setInterval(onVisible, 60_000);
    window.addEventListener("focus", onFocus);
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      window.clearTimeout(start);
      window.clearInterval(timer);
      window.removeEventListener("focus", onFocus);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [visible, load]);

  async function lift(id: Hold["id"]) {
    await liftHold(id);
    // An earlier poll could still include the hold that was just lifted.
    pending.current?.abort();
    setHolds((active) => active?.filter((hold) => hold.id !== id) ?? null);
  }

  return { holds, error, lift };
}

type HoldsProps = ReturnType<typeof useHolds> & { renderMessage: (item: BoardItem) => ReactNode };

export function HoldsTab({ holds, error, lift, renderMessage }: HoldsProps) {
  return (
    <section className="holds" aria-labelledby="holds-heading">
      <h1 id="holds-heading">{holds ? `${holds.length} active holds` : "Holds"}</h1>
      {error && <p className="empty holds-error" role="alert">Could not load holds: {error}</p>}
      {!holds && !error && <p className="empty" role="status">Loading holds…</p>}
      {holds?.length === 0 && <p className="empty holds-empty">No active holds. Agents are free on every PR.</p>}
      <div className="holds-grid">
        {holds?.map((hold) => <HoldCard key={hold.id} hold={hold} lift={lift} renderMessage={renderMessage} />)}
      </div>
    </section>
  );
}

function HoldCard({ hold, lift, renderMessage }: Pick<HoldsProps, "lift" | "renderMessage"> & { hold: Hold }) {
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const time = etLabel(hold.ethan_quote_at);
  const title = `${refLabel(hold)} · ${hold.plain_name}`;
  const scope = scopeText(hold.scope);
  const context = [
    hold.ethan_quote?.trim() && `Ethan${time ? `, ${time}` : ""}: "${hold.ethan_quote}"`,
    scope && `Blocks: ${scope}`,
    hold.expires_or_condition?.trim(),
  ].filter(Boolean).join(" · ");

  async function confirm() {
    setBusy(true);
    setError("");
    try {
      await lift(hold.id);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : String(failure));
      setBusy(false);
    }
  }

  return (
    <article className="card hold-card">
      <h2 className="card-title">{title}</h2>
      <p>Blocks: {scope}</p>
      <blockquote className="context">
        <p>{hold.ethan_quote}</p>
        <footer>Ethan{time && `, ${time}`}</footer>
      </blockquote>
      <p>Set by {hold.set_by}</p>
      {hold.expires_or_condition && <p>{hold.expires_or_condition}</p>}
      <div className="hold-actions">
        {confirming ? (
          <div className="hold-confirm">
            <p>Lift this hold? Agents can start work on it right away.</p>
            <div className="settings-actions">
              <button className="btn" type="button" onClick={confirm} disabled={busy}>Yes, lift it</button>
              <button className="btn ghost" type="button" disabled={busy} onClick={() => {
                setConfirming(false);
                setError("");
              }}>Cancel</button>
            </div>
            {error && <p className="settings-error" role="alert">{error}</p>}
          </div>
        ) : (
          <button className="btn ghost" type="button" onClick={() => setConfirming(true)}>Lift</button>
        )}
        {renderMessage({
          item_id: String(hold.id),
          item_section: "hold",
          item_title: title,
          item_who: hold.set_by,
          item_status: scope,
          item_link: bareUrl(hold.pr_or_ticket) ?? undefined,
          item_context: context || undefined,
        })}
      </div>
    </article>
  );
}
