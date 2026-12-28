import { useState } from "react";
import type { FormEvent } from "react";
import { api, errorMessage, formatDate } from "../lib/api";
import { tr } from "../lib/i18n";
import { Notice } from "./AppShell";

/* What an administrator does with a therapist's account: the last day of the licence, and suspension. */

/** Empty until the administrator has looked: approving is not possible without an answer. */
export type LicenseAnswer = { day: string; none: boolean };
export const licenseBody = (a: LicenseAnswer) => ({ licenseExpiresAt: a.none ? null : a.day });
export const answered = (a: LicenseAnswer) => a.none || Boolean(a.day);
export function LicenseDate({ value, onChange }: { value: LicenseAnswer; onChange: (v: LicenseAnswer) => void }) {
  return (
    <>
      <label className="th-field"><span>{tr("License valid until (read it on the document)")}</span><input type="date" min={new Date().toISOString().slice(0, 10)} value={value.day} disabled={value.none} onChange={(e) => onChange({ ...value, day: e.target.value })} /></label>
      <label className="th-check-row th-check-row--compact"><input type="checkbox" checked={value.none} onChange={(e) => onChange({ ...value, none: e.target.checked })} /><span><strong>{tr("The license shows no last day")}</strong></span></label>
    </>
  );
}

export function LicenseForm({ userId, onDone }: { userId: string; onDone: () => Promise<unknown> }) {
  const [value, setValue] = useState<LicenseAnswer>({ day: "", none: false }); const [busy, setBusy] = useState(false); const [error, setError] = useState(""); const [done, setDone] = useState(false);
  async function submit(event: FormEvent) {
    event.preventDefault(); setBusy(true); setError(""); setDone(false);
    try { await api(`/admin/therapists/${userId}/license`, { body: licenseBody(value) }); setValue({ day: "", none: false }); setDone(true); await onDone(); }
    catch (err) { setError(errorMessage(err)); } finally { setBusy(false); }
  }
  return (
    <form className="th-panel th-panel--auto th-form-panel" onSubmit={submit} noValidate>
      <h2>{tr("Check the license again")}</h2>
      <p className="th-muted">{tr("After a renewal: open the new license above, compare the name and number, and enter its last day. After that day the therapist can't plan or start sessions.")}</p>
      <LicenseDate value={value} onChange={setValue} />
      <Notice kind="error">{error}</Notice>
      <Notice kind="success">{done ? tr("Saved. The therapist was notified.") : ""}</Notice>
      <button className="th-button th-button--outline th-button--small" disabled={busy || !answered(value)}>{busy ? tr("Saving…") : tr("Save")}</button>
    </form>
  );
}

export function SuspendForm({ userId, suspended, onDone }: { userId: string; suspended: boolean; onDone: () => Promise<unknown> }) {
  const [reason, setReason] = useState(""); const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false); const [error, setError] = useState(""); const [result, setResult] = useState<{ text: string; silent: boolean } | null>(null);
  async function submit(event: FormEvent) {
    event.preventDefault(); setBusy(true); setError(""); setResult(null);
    const body = { reason: reason.trim(), password };
    try {
      if (suspended) { await api(`/admin/therapists/${userId}/reinstate`, { body }); setResult({ text: tr("The account is active again. The therapist can sign in."), silent: false }); }
      else {
        const r = await api<{ endedSessions: number; cancelledSessions: number; headsetSilent: boolean }>(`/admin/therapists/${userId}/suspend`, { body });
        setResult({ text: tr("The account is suspended. Sessions ended: {0}. Sessions cancelled: {1}.", [r.endedSessions, r.cancelledSessions]), silent: r.headsetSilent });
      }
      setReason(""); await onDone();
    } catch (err) { setError(errorMessage(err)); } finally { setPassword(""); setBusy(false); }
  }
  return (
    <form className="th-panel th-panel--auto th-form-panel" onSubmit={submit} noValidate>
      <h2>{suspended ? tr("Lift the suspension") : tr("Suspend this therapist")}</h2>
      <p className="th-muted">{suspended
        ? tr("The therapist can sign in and work with their patients again. Cancelled sessions stay cancelled.")
        : tr("For a withdrawn license or a serious complaint. They are signed out at once, a running session ends, and planned sessions are cancelled. Their patients are told, without the reason. Nothing is deleted.")}</p>
      <label className="th-field"><span>{tr("Reason (kept in the audit trail)")}</span><input value={reason} maxLength={500} onChange={(e) => setReason(e.target.value)} /></label>
      <label className="th-field"><span>{tr("Your own password")}</span><input type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} /></label>
      <Notice kind="error">{error || (result?.silent ? tr("A headset in one of these sessions didn't answer. Call the clinic: somebody must take the headset off.") : "")}</Notice>
      <Notice kind="success">{result?.text}</Notice>
      <button className={`th-button ${suspended ? "th-button--outline" : "th-button--danger"}`} disabled={busy || !password || reason.trim().length < 10}>{busy ? tr("Working…") : suspended ? tr("Lift the suspension") : tr("Suspend")}</button>
    </form>
  );
}

/** The state of a licence in a few words. */
export function licenseState(p: { licenseExpiresAt: string | null; licenseCheckedAt: string | null }) {
  if (!p.licenseExpiresAt) return p.licenseCheckedAt ? tr("No last day on the license") : tr("Not checked yet");
  return p.licenseExpiresAt < new Date().toISOString().slice(0, 10) ? tr("Expired on {0}", [formatDate(p.licenseExpiresAt)]) : tr("Valid until {0}", [formatDate(p.licenseExpiresAt)]);
}
