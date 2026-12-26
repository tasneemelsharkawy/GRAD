import { useEffect, useState } from "react";
import { Link } from "../lib/router";
import { api, errorMessage, formatDate, formatDateTime, useApi } from "../lib/api";
import type { SessionUser } from "../lib/api";
import { formatSeconds, tr, trText } from "../lib/i18n";
import type { ApiText } from "../lib/i18n";
import { ErrorState, Heading, Loading, Notice, Shell } from "./AppShell";
import "../styles/clinical.css";

/* ------------------------------ before the next session ------------------------------ */

type SafetyFlag = { id: string; sessionId: string; reasons: ApiText[]; endedAt: string | null; scene: { name: string } | null; patient: { id: string; name: string } };

/** Sessions the therapist should look at first: of every patient, or of one. Shows nothing when there are none. */
export function SafetyFlags({ patientId }: { patientId?: string | undefined }) {
  const { data, error, reload } = useApi<{ flags: SafetyFlag[] }>(`/therapist/safety-flags${patientId ? `?patientId=${patientId}` : ""}`);
  const [notes, setNotes] = useState<Record<string, string>>({}); const [busy, setBusy] = useState(""); const [failed, setFailed] = useState("");
  async function done(id: string) {
    setBusy(id); setFailed("");
    try { await api(`/therapist/safety-flags/${id}/acknowledge`, { body: notes[id]?.trim() ? { note: notes[id]!.trim() } : {} }); await reload(); }
    catch (err) { setFailed(errorMessage(err)); } finally { setBusy(""); }
  }
  // Silence would look like "nothing happened", so a failure is said.
  if (error) return <Notice kind="error">{tr("The safety review couldn't be loaded.")}{" "}<button type="button" className="th-text-button" onClick={() => void reload()}>{tr("Try again")}</button></Notice>;
  if (!data?.flags.length) return null;
  return (
    <section className="th-card cl-flags" aria-labelledby="flags-title">
      <h2 id="flags-title">{tr("Look at this before the next session")}</h2>
      <Notice kind="error">{failed}</Notice>
      <ul>{data.flags.map((f) => (
        <li key={f.id}>
          <p><strong>{f.patient.name}</strong> · {f.endedAt ? formatDate(f.endedAt) : ""}{f.scene ? ` · ${tr(f.scene.name)}` : ""}</p>
          <ul className="cl-plain">{f.reasons.map((r, i) => <li key={i}>{trText(r)}</li>)}</ul>
          <label className="th-field"><span>{tr("Your note (optional, private)")}</span><input value={notes[f.id] ?? ""} maxLength={1000} onChange={(e) => setNotes({ ...notes, [f.id]: e.target.value })} /></label>
          <div className="th-actions">
            <Link className="th-button th-button--outline th-button--small" href={`/therapist/sessions/${f.sessionId}`}>{tr("Open the session")}</Link>
            <button type="button" className="th-button th-button--primary th-button--small" disabled={busy === f.id} onClick={() => done(f.id)}>{tr("I looked at it")}</button>
          </div>
        </li>
      ))}</ul>
    </section>
  );
}

/* ------------------------------ looking back at a session ------------------------------ */

type ReplayEvent = { id: string; source: "SYSTEM" | "THERAPIST" | "VR_CLIENT"; type: string; payload: Record<string, unknown> | null; seconds: number };
const SPEEDS = [10, 30, 60];
const clock = (seconds: number) => `${seconds < 0 ? "−" : ""}${Math.floor(Math.abs(seconds) / 60)}:${String(Math.abs(seconds) % 60).padStart(2, "0")}`;

/** The session as it happened. Loaded only when asked for, because opening it is written to the audit log. */
export function SessionReplay({ sessionId, describe }: { sessionId: string; describe: (e: { type: string; payload: Record<string, unknown> | null }) => string }) {
  const [open, setOpen] = useState(false);
  const { data, error, loading, reload } = useApi<{ events: ReplayEvent[]; purgedAt: string | null }>(open ? `/sessions/${sessionId}/replay` : null);
  const [now, setNow] = useState(0); const [playing, setPlaying] = useState(false); const [speed, setSpeed] = useState(30);
  // What happened before the start (planning, pairing) is not part of the session itself.
  const events = data?.events.filter((e) => e.seconds >= 0) ?? [];
  const end = events.at(-1)?.seconds ?? 0;
  useEffect(() => {
    if (!playing) return;
    const t = window.setInterval(() => setNow((n) => Math.min(end, n + speed / 4)), 250);
    return () => window.clearInterval(t);
  }, [playing, speed, end]);
  useEffect(() => { if (playing && now >= end) setPlaying(false); }, [playing, now, end]);
  const past = events.filter((e) => e.seconds <= now);
  return (
    <section className="th-panel th-panel--auto" aria-labelledby="replay-title">
      <div className="th-panel-head"><h2 id="replay-title">{tr("Session replay")}</h2>{!open && <button type="button" className="th-chip" onClick={() => setOpen(true)}>{tr("Open the timeline")}</button>}</div>
      <p className="th-fineprint">{tr("Go through the session step by step: ratings, changes, stops and connections, in the order in which they happened.")}</p>
      {loading && <Loading />}
      {error && <ErrorState error={error} onRetry={reload} />}
      {data && events.length === 0 && <p className="th-empty">{data.purgedAt ? tr("Detailed headset data was deleted on {0} under the retention policy. The results and the report remain.", [formatDate(data.purgedAt)]) : tr("Nothing recorded yet.")}</p>}
      {events.length > 0 && (
        <>
          <div className="cl-replay">
            <button type="button" className="th-button th-button--primary th-button--small" onClick={() => { if (now >= end) setNow(0); setPlaying(!playing); }}>{playing ? tr("Pause") : tr("Play")}</button>
            <input type="range" min={0} max={end} step={1} value={now} aria-label={tr("Time in the session")} aria-valuetext={formatSeconds(Math.round(now))} onChange={(e) => { setPlaying(false); setNow(Number(e.target.value)); }} />
            <span dir="ltr">{clock(Math.round(now))} / {clock(end)}</span>
            <select className="th-select" value={speed} aria-label={tr("Speed")} onChange={(e) => setSpeed(Number(e.target.value))}>{SPEEDS.map((s) => <option key={s} value={s}>{s}×</option>)}</select>
          </div>
          <ol className="th-events">{past.slice().reverse().map((e) => (
            <li key={e.id}><span className={`th-event-source is-${e.source.toLowerCase()}`}>{e.source === "VR_CLIENT" ? "VR" : e.source === "THERAPIST" ? tr("You") : tr("System")}</span>
              <span>{describe(e)}</span><time dir="ltr">{clock(e.seconds)}</time></li>
          ))}</ol>
        </>
      )}
    </section>
  );
}

/* ------------------------------ help for the patient ------------------------------ */

/** Shown after a very high rating. `watch` makes it look again, for example after a rating on the same page. */
export function CrisisHelp({ watch }: { watch?: unknown }) {
  const { data, reload } = useApi<{ notice: { id: string } | null }>("/patient/crisis");
  const [closed, setClosed] = useState(""); const [error, setError] = useState("");
  useEffect(() => { void reload(); }, [watch, reload]);
  const notice = data?.notice;
  if (!notice || notice.id === closed) return null;
  async function close(id: string) {
    setError("");
    try { await api(`/patient/crisis/${id}/dismiss`, { body: {} }); setClosed(id); } catch (err) { setError(errorMessage(err)); }
  }
  return (
    <section className="th-card cl-crisis" role="alert" aria-labelledby="help-title">
      <h2 id="help-title">{tr("That sounded really hard. You don't have to handle it alone.")}</h2>
      <p>{tr("If you or someone else is in immediate danger, call your local emergency number now (for example 122 in Egypt, 112 in the EU, 911 in the US).")}</p>
      <p>{tr("If you are thinking about harming yourself, contact a crisis line in your country or go to the nearest emergency department.")}</p>
      <div className="th-actions">
        <a className="th-button th-button--primary" href="https://findahelpline.com" target="_blank" rel="noreferrer">{tr("Find a crisis line near me")}</a>
        <Link className="th-button th-button--outline" href="/patient/exercises/breathing">{tr("Slow breathing")}</Link>
      </div>
      <p className="th-fineprint">{tr("You see this because you gave a very high distress rating. This is not a diagnosis, and it doesn't say anything about how you are doing overall. If you have an active therapist, they were told about the rating, but may not see it right away.")}</p>
      <Notice kind="error">{error}</Notice>
      <button type="button" className="th-text-button" onClick={() => close(notice.id)}>{tr("I'm okay, close this")}</button>
    </section>
  );
}

/* ------------------------------ feature switches ------------------------------ */

type Flag = { key: string; label: string; description: string; ready: boolean; enabled: boolean; reason: string | null; updatedAt: string | null; updatedBy: string | null };
export function FeatureFlags({ user }: { user: SessionUser }) {
  const { data, error, loading, reload, setData } = useApi<{ flags: Flag[] }>("/admin/flags");
  const [editing, setEditing] = useState(""); const [reason, setReason] = useState(""); const [busy, setBusy] = useState(false); const [failed, setFailed] = useState("");
  async function change(flag: Flag) {
    if (reason.trim().length < 10) { setFailed(tr("Explain the reason in at least 10 characters")); return; }
    setBusy(true); setFailed("");
    try { setData(await api(`/admin/flags/${flag.key}`, { method: "PUT", body: { enabled: !flag.enabled, reason: reason.trim() } })); setEditing(""); setReason(""); }
    catch (err) { setFailed(errorMessage(err)); } finally { setBusy(false); }
  }
  return (
    <Shell user={user} tab="features">
      <div className="th-narrow th-narrow--wide">
        <Heading kicker={tr("ADMINISTRATION")} title={tr("Features")}>{tr("Switch scenes and new features on or off. A scene may be switched on for patients only after its test on a real headset is signed.")}</Heading>
        {loading && <Loading />}
        {error && <ErrorState error={error} onRetry={reload} />}
        <ul className="th-stack">{data?.flags.map((f) => (
          <li key={f.key} className="th-card" data-flag={f.key}>
            <div className="th-appointment-head"><h2>{tr(f.label)}</h2><span className={`th-tag${f.enabled ? " is-ok" : ""}`}>{f.enabled ? tr("On") : f.ready ? tr("Off") : tr("Not available yet")}</span></div>
            <p className="th-muted">{tr(f.description)}</p>
            {f.reason && <p className="th-fineprint">{tr("Last change: {0}", [f.reason])}{f.updatedAt ? ` · ${formatDateTime(f.updatedAt)}` : ""}{f.updatedBy ? ` · ${f.updatedBy}` : ""}</p>}
            {editing === f.key ? (
              <>
                <label className="th-field"><span>{f.enabled ? tr("Why switch it off?") : tr("Why switch it on? For a scene, give the row of its signed headset test.")}</span><input value={reason} maxLength={500} onChange={(e) => setReason(e.target.value)} /></label>
                <Notice kind="error">{failed}</Notice>
                <div className="th-actions"><button type="button" className={`th-button th-button--small th-button--${f.enabled ? "danger" : "primary"}`} disabled={busy} onClick={() => change(f)}>{f.enabled ? tr("Switch off") : tr("Switch on")}</button><button type="button" className="th-button th-button--outline th-button--small" onClick={() => setEditing("")}>{tr("Cancel")}</button></div>
              </>
            ) : f.ready && <button type="button" className="th-button th-button--outline th-button--small" onClick={() => { setEditing(f.key); setReason(""); setFailed(""); }}>{tr("Change")}</button>}
          </li>
        ))}</ul>
      </div>
    </Shell>
  );
}
