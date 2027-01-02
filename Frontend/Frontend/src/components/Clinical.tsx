import { useEffect, useId, useRef, useState } from "react";
import type { ReactNode } from "react";
import { ApiError, api, errorMessage, formatDate, formatDateTime, useApi } from "../lib/api";
import type { SceneConfig } from "../lib/api";
import { CATEGORY_LABEL, DIRECTION_LABEL, RECOMMENDATION_STATUS, REPORT_SECTIONS } from "../lib/clinical";
import type { Gate, Recommendation, Report, ReportSections } from "../lib/clinical";
import { fromTo, getLang, tr, trText } from "../lib/i18n";
import { Link } from "../lib/router";
import { ConfirmDialog, ErrorState, Loading, Notice } from "./AppShell";
import { SceneConfigEditor, formatValue } from "./Scenes";
import { CheckIcon, CloseIcon } from "./TherapistIcons";
import "../styles/clinical.css";

/** A modal with a form in it. Escape and the backdrop close it, and focus returns to where it was. */
export function Dialog({ title, children, onClose }: { title: string; children: ReactNode; onClose: () => void }) {
  const titleId = useId();
  const box = useRef<HTMLDivElement>(null);
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    box.current?.querySelector<HTMLElement>("textarea, input, select, button")?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") close.current();
      if (e.key !== "Tab" || !box.current) return;
      const items = [...box.current.querySelectorAll<HTMLElement>("a[href], button:not(:disabled), textarea, input, select")];
      const first = items[0], last = items[items.length - 1];
      if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last?.focus(); }
      else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first?.focus(); }
    };
    document.addEventListener("keydown", onKey);
    return () => { document.removeEventListener("keydown", onKey); previous?.focus(); };
  }, []);
  return (
    <div className="th-dialog-backdrop" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div ref={box} className="th-dialog cl-dialog" role="dialog" aria-modal="true" aria-labelledby={titleId}><h2 id={titleId}>{title}</h2>{children}</div>
    </div>
  );
}

/* ------------------------------------------------------------------ stage gate */

export function GateCriteria({ gate }: { gate: Gate }) {
  return (
    <ul className="cl-criteria">
      {gate.criteria.map((c, i) => <li key={i} className={c.met ? "is-met" : "is-unmet"}>{c.met ? <CheckIcon /> : <CloseIcon />}<span><span className="th-sr">{c.met ? tr("Met:") : tr("Not met:")} </span>{trText(c)}</span></li>)}
    </ul>
  );
}

/** Thrown when the therapist closes the override dialog: the action was not carried out, and that is not an error. */
export class OverrideCancelled extends Error {}

/**
 * Runs an action that the stage gate may stop. When it does, shows what is missing and asks for a reason; the action
 * is then repeated with that reason, which the server records. Render `dialog` somewhere on the page.
 */
export function useStageGate() {
  const [asking, setAsking] = useState<{ gate: Gate; answer: (reason: string | null) => void } | null>(null);
  async function guard<T>(action: (overrideReason?: string) => Promise<T>): Promise<T> {
    try { return await action(); } catch (err) {
      if (!(err instanceof ApiError) || err.code !== "STAGE_GATE_BLOCKED") throw err;
      const reason = await new Promise<string | null>((answer) => setAsking({ gate: err.details as Gate, answer }));
      setAsking(null);
      if (!reason) throw new OverrideCancelled();
      return action(reason);
    }
  }
  const dialog = asking && <OverrideDialog gate={asking.gate} onAnswer={asking.answer} />;
  return { guard, dialog };
}

function OverrideDialog({ gate, onAnswer }: { gate: Gate; onAnswer: (reason: string | null) => void }) {
  const [reason, setReason] = useState("");
  const missing = 10 - reason.trim().length;
  return (
    <Dialog title={tr("Level {0} isn't open yet", [gate.targetLevel])} onClose={() => onAnswer(null)}>
      <p className="th-muted">{tr("For this patient, levels up to {0} are open now. These are the criteria for level {1}:", [gate.maxAllowedLevel, gate.targetLevel])}</p>
      <GateCriteria gate={gate} />
      <label className="th-field"><span>{tr("Clinical reason for overriding the criteria")}</span>
        <textarea className="th-textarea" rows={3} maxLength={1000} value={reason} onChange={(e) => setReason(e.target.value)} placeholder={tr("e.g. The patient practised this level at the pool last week with low distress.")} /></label>
      <p className="th-fineprint" aria-live="polite">{missing > 0 ? tr("Write at least 10 characters. The reason is saved in the decision log with your name and the time.") : tr("The reason is saved in the decision log with your name and the time.")}</p>
      <button type="button" className="th-button th-button--light" onClick={() => onAnswer(null)}>{tr("Go back")}</button>
      <button type="button" className="th-button th-button--danger" disabled={missing > 0} onClick={() => onAnswer(reason.trim())}>{tr("Override and continue")}</button>
    </Dialog>
  );
}

/* ------------------------------------------------------------------ recommendations */

const EFFECT: Record<string, { mark: string; label: string }> = { ease: { mark: "↓", label: "Reason to ease:" }, hold: { mark: "=", label: "Reason to stay:" }, advance: { mark: "↑", label: "Reason to move up:" } };
const EXPOSURE_KEYS = ["exposureStage", "floorLevel", "distanceFromPool", "distanceFromWater", "distanceFromEdge", "sharkDistance", "waterDepth", "seaDepth", "waterClarity", "waterMovement", "waveHeight", "safetyRail", "breathingGuide", "safetyReminders", "gazeTargets", "deepWaterFloat"];

/** A proposal for the next session, with its reasons. Nothing in it is used before the therapist approves it. */
export function RecommendationCard({ rec, onDecided, showPatient }: { rec: Recommendation; onDecided: () => void; showPatient?: boolean }) {
  const { guard, dialog } = useStageGate();
  const [editing, setEditing] = useState(false);
  const proposed = { ...rec.baseConfig, ...Object.fromEntries(rec.changes.map((c) => [c.parameter, c.value])) } as SceneConfig;
  const [draft, setDraft] = useState<SceneConfig>(proposed);
  const [note, setNote] = useState(""); const [busy, setBusy] = useState(""); const [error, setError] = useState("");
  const definition = (key: string) => rec.scene.parameters.find((p) => p.key === key);
  const value = (key: string, v: unknown) => { const def = definition(key); return def ? formatValue(def, v) : String(v); };
  const pending = rec.status === "PENDING";
  async function decide(decision: "approve" | "modify" | "reject") {
    setBusy(decision); setError("");
    const changes = Object.fromEntries(Object.entries(draft).filter(([key, v]) => rec.baseConfig[key] !== v));
    try {
      await guard((overrideReason) => api(`/therapist/recommendations/${rec.id}/decision`, { body: { decision, ...(decision === "modify" ? { changes } : {}), ...(note.trim() ? { note: note.trim() } : {}), ...(overrideReason ? { overrideReason } : {}) } }));
      onDecided();
    } catch (err) { if (!(err instanceof OverrideCancelled)) setError(errorMessage(err)); } finally { setBusy(""); }
  }
  const level = rec.approvedLevel ?? rec.proposedLevel;
  const final = rec.finalChanges ? Object.entries(rec.finalChanges) : null;
  return (
    <article className={`th-panel th-panel--auto cl-rec is-${rec.direction.toLowerCase()}`}>
      <header className="th-panel-head">
        <div><span className="th-kicker">{tr(rec.scene.name)}</span><h3>{showPatient ? <Link href={`/therapist/patients/${rec.patient.id}/progress`}>{rec.patient.name}</Link> : tr(DIRECTION_LABEL[rec.direction])}</h3></div>
        <span className={`th-tag${rec.status === "APPROVED" || rec.status === "MODIFIED" ? " is-ok" : ""}`}>{tr(RECOMMENDATION_STATUS[rec.status])}</span>
      </header>
      <p className="cl-direction">{showPatient && <strong>{tr(DIRECTION_LABEL[rec.direction])}</strong>}<span>{level === rec.currentLevel ? tr("Level {0}", [level]) : tr("Level {0}", [fromTo(rec.currentLevel, level)])}</span>
        {rec.sourceSession && <span className="th-muted">{tr("Based on the session of {0}", [formatDate(rec.sourceSession.endedAt)])}</span>}</p>
      <div><h4 className="th-subtitle">{tr("Why")}</h4>
        <ul className="cl-factors">{rec.factors.map((f, i) => <li key={i} className={`is-${f.effect}`}><i aria-hidden="true">{EFFECT[f.effect]!.mark}</i><span><span className="th-sr">{tr(EFFECT[f.effect]!.label)} </span>{trText(f)}</span></li>)}</ul></div>
      <div><h4 className="th-subtitle">{final ? tr("Approved settings") : tr("Proposed settings")}</h4>
        {(final ?? rec.changes).length === 0 && <p className="th-muted">{tr("No changes: repeat the same settings.")}</p>}
        {final
          ? <ul className="cl-changes">{final.map(([key, v]) => <li key={key}><span><strong>{tr(definition(key)?.label ?? key)}</strong></span><b>{fromTo(value(key, rec.baseConfig[key]), value(key, v))}</b></li>)}</ul>
          : <ul className="cl-changes">{rec.changes.map((c) => <li key={c.parameter}><span><small>{tr(CATEGORY_LABEL[c.category])}</small><strong>{tr(definition(c.parameter)?.label ?? c.parameter)}</strong><em>{trText(c.reason)}</em></span><b>{fromTo(value(c.parameter, c.previous), value(c.parameter, c.value))}{c.raisesExposure && <small className="cl-raise">{tr("Raises exposure")}</small>}</b></li>)}</ul>}
      </div>
      {rec.overrideReason && <p className="th-note"><strong>{tr("Override reason")}</strong> {rec.overrideReason}</p>}
      {rec.decisionNote && <p className="th-note"><strong>{tr("Your note")}</strong> {rec.decisionNote}</p>}
      {pending ? (
        <>
          {editing && <div className="cl-edit"><h4 className="th-subtitle">{tr("Set your own plan")}</h4><SceneConfigEditor slug={rec.scene.slug} changed={Object.keys(draft).filter((k) => draft[k] !== proposed[k])} parameters={rec.scene.parameters.filter((p) => EXPOSURE_KEYS.includes(p.key))} value={draft} onChange={setDraft} disabled={Boolean(busy)} /></div>}
          <label className="th-field"><span>{tr("Note for the decision log (optional)")}</span><input value={note} maxLength={1000} onChange={(e) => setNote(e.target.value)} /></label>
          <Notice kind="error">{error}</Notice>
          <div className="th-actions">
            {editing
              ? <><button type="button" className="th-button th-button--primary th-button--small" disabled={Boolean(busy)} onClick={() => decide("modify")}>{busy ? tr("Saving…") : tr("Approve my version")}</button>
                <button type="button" className="th-button th-button--outline th-button--small" disabled={Boolean(busy)} onClick={() => { setEditing(false); setDraft(proposed); }}>{tr("Discard changes")}</button></>
              : <><button type="button" className="th-button th-button--primary th-button--small" disabled={Boolean(busy)} onClick={() => decide("approve")}>{busy === "approve" ? tr("Saving…") : tr("Approve")}</button>
                <button type="button" className="th-button th-button--outline th-button--small" disabled={Boolean(busy)} onClick={() => setEditing(true)}>{tr("Change it")}</button>
                <button type="button" className="th-button th-button--danger th-button--small" disabled={Boolean(busy)} onClick={() => decide("reject")}>{busy === "reject" ? tr("Saving…") : tr("Reject")}</button></>}
          </div>
          <p className="th-fineprint">{tr("Calculated by fixed rules from this patient's results. It is only a proposal: nothing changes until you approve it, and an approved plan is used only when you add it to a session.")}</p>
        </>
      ) : rec.status !== "REJECTED" && (rec.appliedSessionId
        ? <Link className="th-text-button" href={`/therapist/sessions/${rec.appliedSessionId}`}>{tr("Open the session that uses this plan")}</Link>
        : <Link className="th-button th-button--primary th-button--small" href={`/therapist/sessions/new?patient=${rec.patient.id}&recommendation=${rec.id}`}>{tr("Plan a session with it")}</Link>)}
      {dialog}
    </article>
  );
}

/* ------------------------------------------------------------------ session report */

export function ReportPanel({ sessionId, patientName, when }: { sessionId: string; patientName: string; when: string }) {
  const { data, error, loading, reload, setData } = useApi<{ report: Report | null }>(`/sessions/${sessionId}/report`);
  const report = data?.report ?? null;
  const [draft, setDraft] = useState<ReportSections | null>(null);
  const [busy, setBusy] = useState(""); const [message, setMessage] = useState<{ kind: "error" | "success"; text: string } | null>(null);
  const [rewriting, setRewriting] = useState(false);
  useEffect(() => { setDraft(report?.sections ?? null); }, [report]);
  const dirty = Boolean(draft && report && REPORT_SECTIONS.some(({ key }) => draft[key] !== report.sections[key]));
  async function run(key: string, action: () => Promise<{ report: Report }>, success: string) {
    setBusy(key); setMessage(null);
    try { setData(await action()); setMessage({ kind: "success", text: success }); } catch (err) { setMessage({ kind: "error", text: errorMessage(err) }); } finally { setBusy(""); setRewriting(false); }
  }
  const write = () => run("write", () => api(`/sessions/${sessionId}/report`, { body: { language: getLang() } }), tr("The draft was written from the headset data."));
  return (
    <section className="th-panel th-panel--auto cl-report" aria-labelledby="report-title">
      <div className="th-panel-head"><h2 id="report-title">{tr("Session report")}</h2>{report && <span className={`th-tag${report.status === "APPROVED" ? " is-ok" : ""}`}>{report.status === "APPROVED" ? tr("Approved") : tr("Draft")}</span>}</div>
      <p className="cl-print-only"><strong>{patientName}</strong> · {when}</p>
      {loading && <Loading />}
      {error && <ErrorState error={error} onRetry={reload} />}
      {data && !report && <><p className="th-muted">{tr("There is no report for this session yet.")}</p><button type="button" className="th-button th-button--light" disabled={busy === "write"} onClick={write}>{busy ? tr("Writing…") : tr("Write a draft")}</button></>}
      {report && draft && (
        <>
          <p className="th-muted cl-no-print">{report.status === "APPROVED" ? tr("Approved on {0}. An approved report can't be changed.", [formatDateTime(report.approvedAt!)]) : tr("This draft uses only what the headset measured. Your private notes are never used. Check it, edit it, then approve it to save it in the record.")}</p>
          {REPORT_SECTIONS.map(({ key, label }) => report.status === "APPROVED"
            ? <div key={key} className="cl-report-section"><h3 className="th-subtitle">{tr(label)}</h3><p lang={report.language} dir="auto" className="th-message-text">{report.sections[key] || "—"}</p></div>
            : <label key={key} className="th-field"><span>{tr(label)}</span><textarea className="th-textarea" lang={report.language} dir="auto" rows={Math.min(9, 2 + draft[key].split("\n").length)} maxLength={5000} value={draft[key]} onChange={(e) => { setDraft({ ...draft, [key]: e.target.value }); setMessage(null); }} /></label>)}
          {message && <Notice kind={message.kind}>{message.text}</Notice>}
          <div className="th-actions cl-no-print">
            {report.status === "DRAFT" && <>
              <button type="button" className="th-button th-button--primary th-button--small" disabled={Boolean(busy)} onClick={() => run("approve", () => api(`/sessions/${sessionId}/report/approve`, { body: { sections: draft } }), tr("The report was approved and saved."))}>{busy === "approve" ? tr("Saving…") : tr("Approve and save")}</button>
              <button type="button" className="th-button th-button--outline th-button--small" disabled={Boolean(busy) || !dirty} onClick={() => run("save", () => api(`/sessions/${sessionId}/report`, { method: "PATCH", body: { sections: draft } }), tr("Your changes to the draft were saved."))}>{busy === "save" ? tr("Saving…") : tr("Save draft")}</button>
              <button type="button" className="th-button th-button--outline th-button--small" disabled={Boolean(busy)} onClick={() => setRewriting(true)}>{tr("Write it again")}</button></>}
            {report.status === "APPROVED" && <button type="button" className="th-button th-button--light th-button--small" onClick={() => window.print()}>{tr("Print or save as PDF")}</button>}
          </div>
        </>
      )}
      {!report && message && <Notice kind={message.kind}>{message.text}</Notice>}
      {rewriting && <ConfirmDialog title={tr("Write the draft again?")} confirmLabel={tr("Write it again")} busy={busy === "write"} onCancel={() => setRewriting(false)} onConfirm={write}>{tr("Your edits to this draft will be lost. The new draft is written in the language you use now.")}</ConfirmDialog>}
    </section>
  );
}
