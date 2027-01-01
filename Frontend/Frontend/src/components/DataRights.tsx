import { useState } from "react";
import type { FormEvent } from "react";
import { navigate } from "../lib/router";
import { api, errorMessage, formatDate, formatDateTime, useApi } from "../lib/api";
import type { SessionUser } from "../lib/api";
import { tr } from "../lib/i18n";
import { Chip, ConfirmDialog, Empty, ErrorState, Heading, Loading, Notice, Shell } from "./AppShell";

/* A patient's own data: a copy to take away, requests a person decides, and the administrators' register of them. */

type Kind = "COPY" | "CORRECTION" | "DELETION" | "RESTRICTION";
type DataRequest = { id: string; kind: Kind; status: "OPEN" | "COMPLETED" | "REFUSED" | "CANCELLED"; note: string | null; answer: string | null; createdAt: string; dueAt: string; closedAt: string | null };
type Registered = DataRequest & { patientCode: string; enteredByAdmin: boolean; overdue: boolean; accountDeleted: boolean };

const KIND_LABEL: Record<Kind, string> = { COPY: "Copy of the data", CORRECTION: "Correction", DELETION: "Deletion of everything", RESTRICTION: "Limit or stop a use" };
const KIND_HELP: Record<Kind, string> = {
  COPY: "For what the file above leaves out, such as your therapist's notes and reports.",
  CORRECTION: "For something that is wrong and that you can't change in your profile.",
  DELETION: "Your account, your sessions and everything else about you is deleted. If the law makes us keep something, we tell you what and why.",
  RESTRICTION: "To object to one use of your data, or to take back your consent to all use of your health data.",
};
const STATUS_LABEL: Record<DataRequest["status"], string> = { OPEN: "Waiting for an answer", COMPLETED: "Done", REFUSED: "Not carried out", CANCELLED: "Taken back" };
const PasswordField = ({ value, onChange }: { value: string; onChange: (v: string) => void }) => (
  <label className="th-field"><span>{tr("Your own password")}</span><input type="password" autoComplete="current-password" value={value} onChange={(e) => onChange(e.target.value)} /></label>
);

function TakeCopy() {
  const [password, setPassword] = useState(""); const [busy, setBusy] = useState(false); const [error, setError] = useState(""); const [done, setDone] = useState(false);
  async function submit(event: FormEvent) {
    event.preventDefault(); setBusy(true); setError(""); setDone(false);
    try {
      const copy = await api("/patient/data/export", { body: { password } });
      const url = URL.createObjectURL(new Blob([JSON.stringify(copy, null, 2)], { type: "application/json" }));
      const link = document.createElement("a");
      link.href = url; link.download = `mindscene-my-data-${new Date().toISOString().slice(0, 10)}.json`;
      document.body.append(link); link.click(); link.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 10_000);
      setDone(true);
    } catch (err) { setError(errorMessage(err)); } finally { setPassword(""); setBusy(false); }
  }
  return (
    <form className="th-panel th-panel--auto th-form-panel" onSubmit={submit} noValidate>
      <h2>{tr("Take a copy of your data")}</h2>
      <p className="th-muted">{tr("One file with your profile, sessions, ratings, exercises, headset data and who opened your record. Other programs can read it. It doesn't include what your therapist wrote: ask for that below.")}</p>
      <PasswordField value={password} onChange={setPassword} />
      <p className="th-fineprint">{tr("The file holds health information. Don't download it on a shared computer.")}</p>
      <Notice kind="error">{error}</Notice>
      <Notice kind="success">{done ? tr("The file was downloaded.") : ""}</Notice>
      <button className="th-button th-button--light" disabled={busy || !password}>{busy ? tr("Working…") : tr("Download my data")}</button>
    </form>
  );
}

export function PatientData({ user }: { user: SessionUser }) {
  const { data, error, loading, reload } = useApi<{ requests: DataRequest[] }>("/patient/data/requests");
  const [kind, setKind] = useState<Kind>("COPY"); const [note, setNote] = useState("");
  const [asking, setAsking] = useState(false); const [busy, setBusy] = useState(""); const [message, setMessage] = useState<{ kind: "error" | "success"; text: string } | null>(null);
  async function send() {
    setBusy("send"); setMessage(null);
    try { await api("/patient/data/requests", { body: { kind, ...(note.trim() ? { note: note.trim() } : {}) } }); setNote(""); setMessage({ kind: "success", text: tr("Your request was sent. You will get an answer here.") }); await reload(); }
    catch (err) { setMessage({ kind: "error", text: errorMessage(err) }); } finally { setBusy(""); setAsking(false); }
  }
  async function cancel(id: string) {
    setBusy(id); setMessage(null);
    try { await api(`/patient/data/requests/${id}/cancel`, { method: "POST" }); await reload(); } catch (err) { setMessage({ kind: "error", text: errorMessage(err) }); } finally { setBusy(""); }
  }
  function submit(event: FormEvent) { event.preventDefault(); if (kind === "DELETION") setAsking(true); else void send(); }
  return (
    <Shell user={user} tab="settings" back="/patient/settings">
      <div className="th-narrow th-narrow--wide">
        <Heading kicker={tr("PRIVACY")} title={tr("Your data")}>{tr("Take a copy of your data, or ask us to correct it, delete it or stop using it.")}</Heading>
        <TakeCopy />
        <form className="th-panel th-panel--auto th-form-panel" onSubmit={submit} noValidate>
          <h2>{tr("Ask us something about your data")}</h2>
          <p className="th-muted">{tr("A person reads every request and answers within 6 working days.")}</p>
          <label className="th-field"><span>{tr("What would you like?")}</span>
            <select className="th-select" value={kind} onChange={(e) => { setKind(e.target.value as Kind); setMessage(null); }}>{(Object.keys(KIND_LABEL) as Kind[]).map((k) => <option key={k} value={k}>{tr(KIND_LABEL[k])}</option>)}</select></label>
          <p className="th-fineprint">{tr(KIND_HELP[kind])}</p>
          <label className="th-field"><span>{kind === "DELETION" ? tr("Anything we should know (optional)") : tr("What is it about?")}</span><textarea className="th-textarea" rows={3} maxLength={2000} value={note} onChange={(e) => setNote(e.target.value)} /></label>
          {message && <Notice kind={message.kind}>{message.text}</Notice>}
          <button className={`th-button ${kind === "DELETION" ? "th-button--danger" : "th-button--light"}`} disabled={Boolean(busy) || (kind !== "DELETION" && note.trim().length < 5)}>{busy === "send" ? tr("Sending…") : tr("Send request")}</button>
        </form>
        {loading && <Loading />}
        {error && <ErrorState error={error} onRetry={reload} />}
        {data && data.requests.length > 0 && <section aria-labelledby="own-requests"><h2 id="own-requests" className="th-section-label">{tr("YOUR REQUESTS")}</h2>
          <ul className="th-stack">{data.requests.map((r) => (
            <li key={r.id} className="th-card">
              <div className="th-appointment-head"><h3>{tr(KIND_LABEL[r.kind])}</h3><span className="th-tag">{tr(STATUS_LABEL[r.status])}</span></div>
              <p className="th-muted">{r.status === "OPEN" ? tr("Sent {0} · answer by {1}", [formatDate(r.createdAt), formatDate(r.dueAt)]) : tr("Sent {0} · closed {1}", [formatDate(r.createdAt), formatDate(r.closedAt ?? r.createdAt)])}</p>
              {r.note && <p className="th-message-text">{r.note}</p>}
              {r.answer && <p className="th-message-text"><strong>{tr("Our answer:")}</strong> {r.answer}</p>}
              {r.status === "OPEN" && <button type="button" className="th-text-button" disabled={busy === r.id} onClick={() => cancel(r.id)}>{tr("Take back this request")}</button>}
            </li>
          ))}</ul></section>}
        {asking && <ConfirmDialog title={tr("Ask us to delete everything?")} confirmLabel={tr("Yes, send the request")} busy={busy === "send"} onCancel={() => setAsking(false)} onConfirm={send}>{tr("When we carry it out, your account, sessions and results are gone for good, and your therapist can't see them any more. Take a copy first if you want to keep something. You can take the request back until then.")}</ConfirmDialog>}
      </div>
    </Shell>
  );
}

/* ---------- administrators ---------- */

function Decide({ request, onDone }: { request: Registered; onDone: () => Promise<unknown> }) {
  const [answer, setAnswer] = useState(""); const [password, setPassword] = useState(""); const [busy, setBusy] = useState(false); const [error, setError] = useState(""); const [asking, setAsking] = useState(false);
  const deletion = request.kind === "DELETION";
  async function decide(decision: "COMPLETED" | "REFUSED") {
    setBusy(true); setError("");
    try { await api(`/admin/data-requests/${request.id}/decision`, { body: { decision, answer: answer.trim(), password } }); setPassword(""); await onDone(); }
    catch (err) { setError(errorMessage(err)); setPassword(""); } finally { setBusy(false); setAsking(false); }
  }
  const ready = answer.trim().length >= 10 && Boolean(password) && !busy;
  return (
    <div className="th-form-panel">
      <p className="th-fineprint">{deletion ? tr("Before you delete, check with whoever is responsible whether the law makes you keep something. Deleting can't be undone.") : tr("Do what was asked first, then write here what you did.")}</p>
      <label className="th-field"><span>{tr("Answer for the patient")}</span><textarea className="th-textarea" rows={3} maxLength={2000} value={answer} onChange={(e) => setAnswer(e.target.value)} /></label>
      <PasswordField value={password} onChange={setPassword} />
      <Notice kind="error">{error}</Notice>
      <div className="th-actions">
        <button type="button" className={`th-button ${deletion ? "th-button--danger" : "th-button--primary"} th-button--small`} disabled={!ready} onClick={() => (deletion ? setAsking(true) : void decide("COMPLETED"))}>{deletion ? tr("Delete the patient's data") : tr("Mark as done")}</button>
        <button type="button" className="th-button th-button--outline th-button--small" disabled={!ready} onClick={() => decide("REFUSED")}>{tr("Don't carry it out")}</button>
      </div>
      {asking && <ConfirmDialog title={tr("Delete everything about patient #{0}?", [request.patientCode])} confirmLabel={tr("Yes, delete for good")} busy={busy} onCancel={() => setAsking(false)} onConfirm={() => decide("COMPLETED")}>{tr("The account, sessions, results, notes, reports and exercises are deleted. Only this request and the audit trail stay. This can't be undone.")}</ConfirmDialog>}
    </div>
  );
}

function Register({ onDone }: { onDone: () => Promise<unknown> }) {
  const [code, setCode] = useState(""); const [kind, setKind] = useState<Kind>("COPY"); const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false); const [message, setMessage] = useState<{ kind: "error" | "success"; text: string } | null>(null);
  async function submit(event: FormEvent) {
    event.preventDefault(); setBusy(true); setMessage(null);
    try { await api("/admin/data-requests", { body: { patientCode: code, kind, ...(note.trim() ? { note: note.trim() } : {}) } }); setCode(""); setNote(""); setMessage({ kind: "success", text: tr("The request is in the register.") }); await onDone(); }
    catch (err) { setMessage({ kind: "error", text: errorMessage(err) }); } finally { setBusy(false); }
  }
  return (
    <form className="th-panel th-panel--auto th-form-panel" onSubmit={submit} noValidate>
      <h2>{tr("Enter a request you got another way")}</h2>
      <p className="th-muted">{tr("By email, by phone or in person. First make sure it is really the patient.")}</p>
      <div className="th-form-grid">
        <label className="th-field"><span>{tr("Patient code")}</span><input inputMode="numeric" dir="ltr" maxLength={9} value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ""))} /></label>
        <label className="th-field"><span>{tr("Kind of request")}</span><select className="th-select" value={kind} onChange={(e) => setKind(e.target.value as Kind)}>{(Object.keys(KIND_LABEL) as Kind[]).map((k) => <option key={k} value={k}>{tr(KIND_LABEL[k])}</option>)}</select></label>
      </div>
      <label className="th-field"><span>{tr("What they asked for, and how you checked who it is")}</span><textarea className="th-textarea" rows={2} maxLength={2000} value={note} onChange={(e) => setNote(e.target.value)} /></label>
      {message && <Notice kind={message.kind}>{message.text}</Notice>}
      <button className="th-button th-button--outline th-button--small" disabled={busy || code.length !== 9}>{busy ? tr("Saving…") : tr("Add to the register")}</button>
    </form>
  );
}

export function DataRequests({ user, search }: { user: SessionUser; search: URLSearchParams }) {
  const status = search.get("status") === "CLOSED" ? "CLOSED" : "OPEN";
  const { data, error, loading, reload } = useApi<{ requests: Registered[] }>(`/admin/data-requests?status=${status}`);
  return (
    <Shell user={user} tab="requests">
      <div className="th-narrow th-narrow--wide">
        <Heading kicker={tr("ADMINISTRATION")} title={tr("Data requests")}>{tr("What patients asked for about their data. Answer each one before its date.")}</Heading>
        <div className="th-chip-row" role="group" aria-label={tr("Filter by status")}>
          <Chip active={status === "OPEN"} onClick={() => navigate("/admin/requests")}>{tr("Waiting for an answer")}</Chip>
          <Chip active={status === "CLOSED"} onClick={() => navigate("/admin/requests?status=CLOSED")}>{tr("Closed")}</Chip>
        </div>
        {loading && <Loading />}
        {error && <ErrorState error={error} onRetry={reload} />}
        {data && data.requests.length === 0 && <Empty>{tr("No requests in this list.")}</Empty>}
        <ul className="th-stack">{data?.requests.map((r) => (
          <li key={r.id} className="th-card">
            <div className="th-appointment-head"><h2>{tr(KIND_LABEL[r.kind])}</h2><span className="th-tag">{r.overdue ? tr("Overdue") : tr(STATUS_LABEL[r.status])}</span></div>
            <p className="th-muted">{tr("Patient #{0}", [r.patientCode])} · {r.status === "OPEN" ? tr("received {0} · answer by {1}", [formatDateTime(r.createdAt), formatDate(r.dueAt)]) : tr("received {0} · closed {1}", [formatDateTime(r.createdAt), formatDateTime(r.closedAt ?? r.createdAt)])}{r.enteredByAdmin ? ` · ${tr("entered by an administrator")}` : ""}{r.accountDeleted ? ` · ${tr("account deleted")}` : ""}</p>
            {r.note && <p className="th-message-text">{r.note}</p>}
            {r.answer && <p className="th-message-text"><strong>{tr("Our answer:")}</strong> {r.answer}</p>}
            {r.status === "OPEN" && <Decide request={r} onDone={() => reload()} />}
          </li>
        ))}</ul>
        {status === "OPEN" && <Register onDone={() => reload()} />}
      </div>
    </Shell>
  );
}
