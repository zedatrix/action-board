import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import type { SettingStatus } from "../server/settings.mjs";

const SETTINGS_PATH = "/__ab/settings";

async function requestSettings(init?: RequestInit): Promise<SettingStatus[]> {
  const response = await fetch(SETTINGS_PATH, init);
  const body = await response.json();
  if (!response.ok || !body.ok) throw new Error("Settings request failed.");
  return body.settings;
}

export function SettingsTab() {
  const [settings, setSettings] = useState<SettingStatus[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    const abort = new AbortController();
    requestSettings({ signal: abort.signal }).then(setSettings, () => {
      if (!abort.signal.aborted) setError("Could not load settings.");
    });
    return () => abort.abort();
  }, []);

  async function update(key: string, value?: string) {
    setBusy(true);
    setError("");
    try {
      const next = await requestSettings({
        method: value === undefined ? "DELETE" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ key, value }),
      });
      setSettings(next);
      return next;
    } catch {
      setError("Could not update settings. Check the value and try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="settings" aria-labelledby="settings-heading">
      <h1 id="settings-heading">Settings</h1>
      <p className="settings-note">Stored on this Mac only in app/.settings.local.json (owner read/write only). Values are never shown again after saving.</p>
      {error && <p className="settings-error" role="alert">{error}</p>}
      {!settings && !error && <p className="settings-note" role="status">Loading settings…</p>}
      {settings?.map((setting) => (
        <SettingRow key={setting.key} setting={setting} busy={busy} update={update} />
      ))}
    </section>
  );
}

function SettingRow({ setting, busy, update }: {
  setting: SettingStatus;
  busy: boolean;
  update: (key: string, value?: string) => Promise<SettingStatus[] | undefined>;
}) {
  const id = useId();
  const input = useRef<HTMLInputElement>(null);
  const [replacing, setReplacing] = useState(false);
  const editing = !setting.secret || !setting.set || replacing;

  async function change(value?: string) {
    const field = input.current;
    if (field && setting.secret) field.value = "";
    const next = await update(setting.key, value);
    if (next) {
      if (field && !setting.secret) field.value = next.find(({ key }) => key === setting.key)?.value ?? "";
      setReplacing(false);
    }
  }

  function save(event: FormEvent) {
    event.preventDefault();
    if (input.current && !busy) void change(input.current.value);
  }

  return (
    <section className="settings-row" aria-labelledby={id}>
      <div className="settings-row-header">
        <h2 id={id}>{setting.label}</h2>
        <span className="settings-chip" data-set={setting.set} aria-live="polite">{setting.set ? "Set" : "Not set"}</span>
        {setting.source && <span className="settings-source">from {setting.source === "settings" ? "settings file" : "environment"}</span>}
      </div>
      <p className="settings-note" id={`${id}-description`}>{setting.description}</p>
      <form className="settings-actions" onSubmit={save}>
        {editing && (
          <>
            <input
              key={setting.secret ? undefined : setting.value}
              ref={input}
              type={setting.secret ? "password" : "text"}
              aria-labelledby={id}
              aria-describedby={`${id}-description`}
              autoComplete="off"
              autoFocus={replacing}
              defaultValue={setting.secret ? "" : setting.value ?? ""}
              disabled={busy}
              required
            />
            <button className="btn" type="submit" disabled={busy}>Save</button>
          </>
        )}
        {setting.secret && setting.set && !replacing && (
          <button className="btn ghost" type="button" disabled={busy} onClick={() => setReplacing(true)}>Replace</button>
        )}
        {replacing && <button className="btn ghost" type="button" disabled={busy} onClick={() => setReplacing(false)}>Cancel</button>}
        {(!setting.secret || setting.set) && (
          <button className="btn ghost" type="button" disabled={busy || setting.source !== "settings"} onClick={() => void change()}>Clear</button>
        )}
      </form>
      {setting.source === "env" && <p className="settings-note">Environment values can only be cleared outside the board.</p>}
    </section>
  );
}
