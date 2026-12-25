import { useEffect, useState } from "react";
import type { FormEvent } from "react";
import { api, errorMessage, formatTime, useApi } from "../lib/api";
import type { SessionStatus, SessionUser, TherapySession, VrStatus } from "../lib/api";
import { useAuth } from "../lib/auth";
import { tr } from "../lib/i18n";
import { ConfirmDialog, Empty, ErrorState, Heading, Loading, Notice, SessionStatusBadge, Shell, VrBadge } from "./AppShell";

/* ------------------------------ stopping at once ------------------------------ */

export type Stopped = { ended: boolean; status: SessionStatus; headsetReachable: boolean; expiredCommands: number; session?: TherapySession };

/** What became of the stop. A headset that doesn't answer can't be told, so the therapist has to act in the room. */
export function StopNotice({ result, hadHeadset }: { result: Stopped; hadHeadset: boolean }) {
  if (!hadHeadset || result.headsetReachable) return <Notice kind="success">{hadHeadset ? tr("The session has ended. The headset goes to its calm state within a few seconds. Check on the patient.") : tr("The session has ended. Check on the patient.")}</Notice>;
  return <Notice kind="error"><strong>{tr("The headset isn't answering.")}</strong>{" "}{tr("The session has ended, but the headset may still show the scene. Speak to the patient now and help them take it off, or ask them to hold the menu button for one second.")}</Notice>;
}

/** One press, no question first: ending a session by mistake does no harm, a delay might. */
export function EmergencyStop({ sessionId, onStopped, small }: { sessionId: string; onStopped: (r: Stopped) => void; small?: boolean }) {
  const [busy, setBusy] = useState(false); const [error, setError] = useState("");
  async function stop() {
    setBusy(true); setError("");
    try { onStopped(await api<Stopped>(`/sessions/${sessionId}/kill`, { body: {} })); }
    catch (err) { setError(errorMessage(err)); } finally { setBusy(false); }
  }
  return (
    <div className="cl-stop">
      <button type="button" className={`th-button th-button--danger${small ? " th-button--small" : ""}`} data-action="emergency-stop" disabled={busy} onClick={stop}>{busy ? tr("Stopping…") : tr("Emergency stop")}</button>
      {error && <Notice kind="error"><strong>{tr("The stop didn't reach the server.")}</strong>{" "}{error}{" "}{tr("Help the patient take the headset off, or ask them to hold the menu button for one second.")}</Notice>}
    </div>
  );
}

/** Asks why, because the reason goes into the audit log. */
export function RevokeHeadset({ sessionId, onRevoked, onCancel }: { sessionId: string; onRevoked: () => void; onCancel: () => void }) {
  const [reason, setReason] = useState(""); const [busy, setBusy] = useState(false); const [error, setError] = useState("");
  async function revoke() {
    if (reason.trim().length < 3) { setError(tr("Write a short reason first.")); return; }
    setBusy(true); setError("");
    try { await api(`/sessions/${sessionId}/vr/revoke`, { body: { reason: reason.trim() } }); onRevoked(); }
    catch (err) { setError(errorMessage(err)); } finally { setBusy(false); }
  }
  return (
    <ConfirmDialog title={tr("Block this headset?")} confirmLabel={tr("Block the headset")} busy={busy} onCancel={onCancel} onConfirm={revoke}>
      <p>{tr("Use this when the headset is lost or stolen. Its key stops working at once, and nothing it still holds is accepted. You can pair another headset with a new code.")}</p>
      <label className="th-field"><span>{tr("What happened?")}</span><input value={reason} maxLength={500} onChange={(e) => setReason(e.target.value)} /></label>
      <Notice kind="error">{error}</Notice>
    </ConfirmDialog>
  );
}

/** Used by the patient about themselves, and by the therapist when the patient says it in the room. */
export function WithdrawConsent({ sessionId, by, onDone, onCancel }: { sessionId: string; by: "PATIENT" | "THERAPIST"; onDone: (r: Stopped) => void; onCancel: () => void }) {
  const [busy, setBusy] = useState(false); const [error, setError] = useState("");
  async function withdraw() {
    setBusy(true); setError("");
    try { onDone(await api<Stopped>(`/sessions/${sessionId}/withdraw-consent`, { body: {} })); }
    catch (err) { setError(errorMessage(err)); } finally { setBusy(false); }
  }
  return (
    <ConfirmDialog title={by === "PATIENT" ? tr("Withdraw your consent?") : tr("Did the patient withdraw consent?")} confirmLabel={by === "PATIENT" ? tr("Withdraw and stop") : tr("Yes, end the session")} cancelLabel={tr("Go back")} busy={busy} onCancel={onCancel} onConfirm={withdraw}>
      <p>{by === "PATIENT" ? tr("The session ends now and the headset is disconnected. You don't have to give a reason. Your therapist will see that you withdrew.") : tr("The session ends now, the headset is disconnected and it can't send any more data. No reason is needed.")}</p>
      <Notice kind="error">{error}</Notice>
    </ConfirmDialog>
  );
}

/* ------------------------------ administrators ------------------------------ */

type LiveRow = { id: string; status: SessionStatus; startedAt: string | null; therapistName: string; patientCode: string | null; vrStatus: VrStatus; hadHeadset: boolean; deviceName: string | null; therapistConnected: boolean };
export function LiveSessions({ user }: { user: SessionUser }) {
  const { data, error, loading, reload } = useApi<{ sessions: LiveRow[] }>("/admin/live-sessions");
  const [stopped, setStopped] = useState<{ result: Stopped; hadHeadset: boolean } | null>(null);
  const [revoking, setRevoking] = useState<string | null>(null); const [blocked, setBlocked] = useState(false);
  useEffect(() => { const t = window.setInterval(() => void reload(), 5000); return () => window.clearInterval(t); }, [reload]);
  return (
    <Shell user={user} tab="live">
      <div className="th-narrow th-narrow--wide">
        <Heading kicker={tr("ADMINISTRATION")} title={tr("Sessions running now")}>{tr("Only for emergencies: stop a session when its therapist can't, or block a lost headset. Clinical content is never shown here.")}</Heading>
        {loading && <Loading />}
        {error && <ErrorState error={error} onRetry={reload} />}
        {stopped && <StopNotice result={stopped.result} hadHeadset={stopped.hadHeadset} />}
        {blocked && <Notice kind="success">{tr("The headset is blocked.")}</Notice>}
        {data && data.sessions.length === 0 && <Empty>{tr("No sessions are running.")}</Empty>}
        <ul className="th-stack">{data?.sessions.map((s) => (
          <li key={s.id} className="th-card">
            <div className="th-appointment-head"><h2>{s.therapistName}</h2><SessionStatusBadge status={s.status} /></div>
            <p className="th-muted">{s.patientCode ? tr("Patient #{0}", [s.patientCode]) : ""}{s.startedAt ? tr(" · started {0}", [formatTime(s.startedAt)]) : ""}{s.deviceName ? ` · ${s.deviceName}` : ""}</p>
            <VrBadge status={s.vrStatus} />
            {!s.therapistConnected && <Notice kind="error">{tr("The therapist's page isn't connected.")}</Notice>}
            <div className="th-actions">
              <EmergencyStop small sessionId={s.id} onStopped={(result) => { setStopped({ result, hadHeadset: s.hadHeadset }); void reload(); }} />
              {s.hadHeadset && <button type="button" className="th-button th-button--outline th-button--small" onClick={() => setRevoking(s.id)}>{tr("Headset lost or stolen")}</button>}
            </div>
          </li>
        ))}</ul>
      </div>
      {revoking && <RevokeHeadset sessionId={revoking} onCancel={() => setRevoking(null)} onRevoked={() => { setRevoking(null); setBlocked(true); void reload(); }} />}
    </Shell>
  );
}

/* ------------------------------ two-step sign-in ------------------------------ */

const CodeField = ({ value, onChange, label }: { value: string; onChange: (v: string) => void; label: string }) => (
  <label className="th-field"><span>{label}</span><input value={value} dir="ltr" autoComplete="one-time-code" maxLength={20} onChange={(e) => onChange(e.target.value)} /></label>
);

function RecoveryCodes({ codes, onDone }: { codes: string[]; onDone: () => void }) {
  return (
    <>
      <Notice kind="success">{tr("Two-step sign-in is on.")}</Notice>
      <p>{tr("Keep these recovery codes somewhere safe, but not on your phone. Each one works once if you lose the app. They are not shown again.")}</p>
      <ul className="cl-codes" dir="ltr">{codes.map((c) => <li key={c}><code>{c}</code></li>)}</ul>
      <button type="button" className="th-button th-button--primary" onClick={onDone}>{tr("I saved them")}</button>
    </>
  );
}

/** For administrators: somebody lost the phone and the recovery codes. */
export function TwoStepReset() {
  const [email, setEmail] = useState(""); const [reason, setReason] = useState(""); const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false); const [error, setError] = useState(""); const [done, setDone] = useState(false);
  async function submit(event: FormEvent) {
    event.preventDefault(); setBusy(true); setError(""); setDone(false);
    try { await api("/admin/two-factor/reset", { body: { email: email.trim(), reason: reason.trim(), password } }); setDone(true); setEmail(""); setReason(""); }
    catch (err) { setError(errorMessage(err)); } finally { setPassword(""); setBusy(false); }
  }
  return (
    <form className="th-panel th-panel--auto th-form-panel" onSubmit={submit} noValidate>
      <h2>{tr("Somebody lost their phone and recovery codes")}</h2>
      <p className="th-muted">{tr("First make sure it is really them: call them on a number you already know, or see them in person. An email is not enough. This turns off their two-step sign-in and signs them out everywhere. They then sign in with their password and set it up again.")}</p>
      <label className="th-field"><span>{tr("Email of the therapist or administrator")}</span><input type="email" dir="ltr" autoComplete="off" value={email} onChange={(e) => setEmail(e.target.value)} /></label>
      <label className="th-field"><span>{tr("Reason, and how you checked who it is")}</span><input value={reason} maxLength={500} onChange={(e) => setReason(e.target.value)} /></label>
      <label className="th-field"><span>{tr("Your own password")}</span><input type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} /></label>
      <Notice kind="error">{error}</Notice>
      <Notice kind="success">{done ? tr("Two-step sign-in was reset. They have been told by email.") : ""}</Notice>
      <button className="th-button th-button--danger" disabled={busy || !email || !password || reason.trim().length < 10}>{busy ? tr("Working…") : tr("Reset two-step sign-in")}</button>
    </form>
  );
}

/** Therapists and administrators only: a code from an authenticator app on top of the password. */
export function TwoStepForm({ user }: { user: SessionUser }) {
  const { refresh } = useAuth();
  const [password, setPassword] = useState(""); const [code, setCode] = useState("");
  const [setup, setSetup] = useState<{ secret: string; uri: string } | null>(null); const [codes, setCodes] = useState<string[] | null>(null);
  const [busy, setBusy] = useState(false); const [error, setError] = useState("");
  const state = user.twoFactor;
  if (!state) return null;
  async function run(event: FormEvent | null, action: () => Promise<void>) {
    event?.preventDefault(); setBusy(true); setError("");
    try { await action(); } catch (err) { setError(errorMessage(err)); } finally { setBusy(false); }
  }
  const clear = () => { setPassword(""); setCode(""); };
  const finish = () => { setCodes(null); setSetup(null); void refresh(); };
  const passwordField = <label className="th-field"><span>{tr("Your password")}</span><input type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} /></label>;
  return (
    <section className="th-panel th-panel--auto th-form-panel" aria-labelledby="two-step-title">
      <div className="th-panel-head"><h2 id="two-step-title">{tr("Two-step sign-in")}</h2><span className={`th-tag${state.enabled ? " is-ok" : ""}`}>{state.enabled ? tr("On") : tr("Off")}</span></div>
      {codes ? <RecoveryCodes codes={codes} onDone={finish} /> : setup ? (
        <form className="cl-steps" onSubmit={(e) => run(e, async () => { setCodes((await api<{ recoveryCodes: string[] }>("/auth/2fa/enable", { body: { code: code.trim() } })).recoveryCodes); clear(); })}>
          <p>{tr("1. In your authenticator app, add an account and choose to enter a key. Type this key:")}</p>
          <p className="cl-secret" dir="ltr"><code>{setup.secret.match(/.{1,4}/g)?.join(" ")}</code></p>
          <p className="th-fineprint"><a href={setup.uri}>{tr("Or open it in the app on this device")}</a></p>
          <CodeField label={tr("2. Enter the 6-digit code the app shows")} value={code} onChange={setCode} />
          <Notice kind="error">{error}</Notice>
          <button className="th-button th-button--primary" disabled={busy || code.trim().length < 6}>{busy ? tr("Checking…") : tr("Turn on")}</button>
        </form>
      ) : !state.enabled ? (
        <form className="cl-steps" onSubmit={(e) => run(e, async () => { setSetup(await api("/auth/2fa/setup", { body: { password } })); clear(); })}>
          <p className="th-muted">{tr("Your account opens patient records. With two-step sign-in, a stolen password alone isn't enough to get in: you also enter a code from an authenticator app on your phone.")}</p>
          {passwordField}
          <Notice kind="error">{error}</Notice>
          <button className="th-button th-button--primary" disabled={busy || !password}>{busy ? tr("Working…") : tr("Set up")}</button>
        </form>
      ) : (
        <form className="cl-steps" onSubmit={(e) => run(e, async () => { setCodes((await api<{ recoveryCodes: string[] }>("/auth/2fa/recovery-codes", { body: { password, code: code.trim() } })).recoveryCodes); clear(); })}>
          <p className="th-muted">{tr("To get new recovery codes or turn this off, enter your password and a code from the app.")}</p>
          {passwordField}
          <CodeField label={tr("Code from the app or a recovery code")} value={code} onChange={setCode} />
          <Notice kind="error">{error}</Notice>
          <div className="th-actions">
            <button className="th-button th-button--light th-button--small" disabled={busy || !password || code.trim().length < 6}>{tr("New recovery codes")}</button>
            {!state.required && <button type="button" className="th-button th-button--outline th-button--small" disabled={busy || !password || code.trim().length < 6} onClick={() => run(null, async () => { await api("/auth/2fa/disable", { body: { password, code: code.trim() } }); clear(); await refresh(); })}>{tr("Turn off")}</button>}
          </div>
        </form>
      )}
    </section>
  );
}
