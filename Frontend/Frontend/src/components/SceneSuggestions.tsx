import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import type { ComponentProps, FormEvent } from "react";
import { api, errorMessage, formatDate, useApi } from "../lib/api";
import { FEARS, FEAR_GOAL, MOTION_SICKNESS, TRIGGERS } from "../lib/clinical";
import type { FearProfile, SceneSuggestion, SceneSuggestions as Suggestions } from "../lib/clinical";
import { tr } from "../lib/i18n";
import type { ApiText } from "../lib/i18n";
import { Chip, ErrorState, Loading, Notice } from "./AppShell";
import { Dialog as BaseDialog } from "./Clinical";
import { SceneArt, stageName } from "./Scenes";

/** These dialogs open from inside the session form, and a form can't contain another one: they are placed at the end of the page. */
const Dialog = (props: ComponentProps<typeof BaseDialog>) => createPortal(<BaseDialog {...props} />, document.querySelector(".th-page") ?? document.body);

/** Reasons can name another scene, and scene names are translated too. */
const reasonText = (r: ApiText) => tr(r.text, Object.fromEntries(Object.entries(r.params ?? {}).map(([k, v]) => [k, typeof v === "string" ? tr(v) : v])));

const EMPTY: FearProfile = { fears: { pools: 0, openSea: 0, deepWater: 0, sharks: 0, heights: 0 }, triggers: [], motionSickness: "NONE", goal: null, goalNote: null, updatedAt: "" };

function FearProfileDialog({ patientId, profile, onClose, onSaved }: { patientId: string; profile: FearProfile | null; onClose: () => void; onSaved: () => void }) {
  const [form, setForm] = useState<FearProfile>(profile ?? EMPTY);
  const [busy, setBusy] = useState(false); const [error, setError] = useState("");
  async function submit(event: FormEvent) {
    event.preventDefault(); event.stopPropagation(); setError(""); // React also passes events on to the form around the dialog
    if (!form.goal && Object.values(form.fears).every((v) => v === 0)) { setError(tr("Rate at least one fear or choose a goal.")); return; }
    setBusy(true);
    try {
      const { updatedAt: _, ...body } = form;
      await api(`/therapist/patients/${patientId}/fear-profile`, { method: "PUT", body: { ...body, goalNote: form.goalNote?.trim() || null } });
      onSaved();
    } catch (err) { setError(errorMessage(err)); setBusy(false); }
  }
  return (
    <Dialog title={tr("Fear profile")} onClose={onClose}>
      <form className="cl-form" onSubmit={submit} noValidate>
        <p className="th-muted">{tr("Fill this in with the patient. It decides which scenes are suggested. Only you can see it.")}</p>
        <fieldset className="cl-fears"><legend className="th-subtitle">{tr("How strong is each fear? (0–100)")}</legend>
          {FEARS.map((f) => <label key={f.key}><span>{tr(f.label)}<b>{form.fears[f.key]}</b></span>
            <input type="range" min={0} max={100} step={5} value={form.fears[f.key]} onChange={(e) => setForm({ ...form, fears: { ...form.fears, [f.key]: Number(e.target.value) } })} /></label>)}
        </fieldset>
        <div role="group" aria-label={tr("Specific triggers")}><p className="th-subtitle">{tr("Specific triggers")}</p><div className="th-chip-row">
          {TRIGGERS.map((t) => { const on = form.triggers.includes(t.key); return <Chip key={t.key} active={on} onClick={() => setForm({ ...form, triggers: on ? form.triggers.filter((x) => x !== t.key) : [...form.triggers, t.key] })}>{tr(t.label)}</Chip>; })}
        </div></div>
        <div><p className="th-subtitle">{tr("Motion sickness")}</p><div className="th-segmented" role="radiogroup" aria-label={tr("Motion sickness")}>
          {MOTION_SICKNESS.map((m) => <button key={m.key} type="button" role="radio" aria-checked={form.motionSickness === m.key} className={form.motionSickness === m.key ? "is-active" : ""} onClick={() => setForm({ ...form, motionSickness: m.key })}>{tr(m.label)}</button>)}
        </div></div>
        <label className="th-field"><span>{tr("Treatment goal")}</span><select className="th-select" value={form.goal ?? ""} onChange={(e) => setForm({ ...form, goal: (e.target.value || null) as FearProfile["goal"] })}>
          <option value="">{tr("Not decided yet")}</option>{FEARS.map((f) => <option key={f.key} value={f.key}>{tr(FEAR_GOAL[f.key])}</option>)}
        </select></label>
        <label className="th-field"><span>{tr("The goal in the patient's words (optional)")}</span><input dir="auto" value={form.goalNote ?? ""} maxLength={500} onChange={(e) => setForm({ ...form, goalNote: e.target.value })} /></label>
        <Notice kind="error">{error}</Notice>
        <button className="th-button th-button--primary" disabled={busy}>{busy ? tr("Saving…") : tr("Save fear profile")}</button>
        <button type="button" className="th-button th-button--outline" onClick={onClose}>{tr("Go back")}</button>
      </form>
    </Dialog>
  );
}

/** The fear profile on the patient's page. */
export function FearProfileCard({ patientId, canEdit }: { patientId: string; canEdit: boolean }) {
  const { data, error, reload } = useApi<{ profile: FearProfile | null }>(`/therapist/patients/${patientId}/fear-profile`);
  const [editing, setEditing] = useState(false);
  const p = data?.profile;
  const rated = p ? FEARS.filter((f) => p.fears[f.key] > 0).sort((a, b) => p.fears[b.key] - p.fears[a.key]) : [];
  return (
    <section className="th-card">
      <h2 className="th-section-label">{tr("FEAR PROFILE")}</h2>
      {error && <ErrorState error={error} onRetry={reload} />}
      {data && !p && <p className="th-muted">{tr("Not filled in yet. With it, scenes that fit this patient are suggested when you plan a session.")}</p>}
      {p && <ul className="cl-plain">
        {rated.map((f) => <li key={f.key}>{tr(f.label)}: <bdi dir="ltr">{p.fears[f.key]}/100</bdi></li>)}
        {p.goal && <li>{tr("Goal: {0}", [tr(FEAR_GOAL[p.goal])])}</li>}
        {p.goalNote && <li dir="auto">“{p.goalNote}”</li>}
        {p.triggers.length > 0 && <li>{tr("Triggers: {0}", [TRIGGERS.filter((t) => p.triggers.includes(t.key)).map((t) => tr(t.label)).join(tr(", "))])}</li>}
        {p.motionSickness !== "NONE" && <li>{tr("Motion sickness: {0}", [tr(MOTION_SICKNESS.find((m) => m.key === p.motionSickness)!.label)])}</li>}
        <li className="th-fineprint">{tr("Updated {0}", [formatDate(p.updatedAt)])}</li>
      </ul>}
      {data && canEdit && <button type="button" className="th-button th-button--light th-button--small cl-card-action" onClick={() => setEditing(true)}>{p ? tr("Edit fear profile") : tr("Fill in fear profile")}</button>}
      {editing && <FearProfileDialog patientId={patientId} profile={p ?? null} onClose={() => setEditing(false)} onSaved={() => { setEditing(false); void reload(); }} />}
    </section>
  );
}

/** Suggested scenes at the top of the scene picker. Choosing one only fills in the plan. Use a key per patient. */
export function SceneSuggestions({ patientId, canEdit, sceneId, onChoose, onShown }: { patientId: string; canEdit: boolean; sceneId: string; onChoose: (s: SceneSuggestion) => void; onShown: (patientId: string) => void }) {
  const { data, error, loading, reload, setData } = useApi<Suggestions>(`/therapist/patients/${patientId}/scene-suggestions`);
  const [editing, setEditing] = useState(false); const [rejecting, setRejecting] = useState<SceneSuggestion | null>(null);
  const count = data?.suggestions.length ?? 0;
  useEffect(() => { if (count) onShown(patientId); }, [count, patientId]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <section className="cl-suggest" aria-labelledby="suggest-title">
      <div className="th-panel-head"><h3 id="suggest-title" className="th-subtitle">{tr("Suggested for this patient")}</h3>
        {data?.profile && canEdit && <button type="button" className="th-text-button" onClick={() => setEditing(true)}>{tr("Edit fear profile")}</button>}</div>
      {loading && !data && <Loading />}
      {error && <ErrorState error={error} onRetry={reload} />}
      {data && !data.profile && <div className="cl-suggest-empty"><p>{data.basis === "NONE" ? tr("There is nothing to base a suggestion on yet. Fill in the fear profile first.") : tr("Based on earlier sessions only. Fill in the fear profile for better suggestions.")}</p>
        {canEdit && <button type="button" className="th-button th-button--light th-button--small" onClick={() => setEditing(true)}>{tr("Fill in fear profile")}</button>}</div>}
      {data?.basis === "PROFILE" && count > 0 && <p className="th-fineprint">{tr("Based on the fear profile only: there are no completed sessions yet.")}</p>}
      {data?.profile && count === 0 && <p className="th-muted">{tr("No scene fits right now. You can still choose one below.")}</p>}
      <ol className="cl-suggest-list">{data?.suggestions.map((s) => {
        const stage = stageName(s.scene.slug, s.startLevel), chosen = s.scene.id === sceneId;
        return (
          <li key={s.scene.id} className={chosen ? "is-active" : ""}>
            <div className="cl-suggest-top"><SceneArt slug={s.scene.slug} /><span><strong>{tr(s.scene.name)}</strong><small>{tr("Start at level {0}", [s.startLevel])}{stage ? ` · ${tr(stage)}` : ""}</small></span></div>
            <ul className="cl-factors">{s.reasons.map((r) => <li key={r.text}><i aria-hidden="true">{r.effect === "for" ? "+" : "!"}</i><span>{r.effect === "caution" && <span className="th-sr">{tr("Take care:")} </span>}{reasonText(r)}</span></li>)}</ul>
            <div className="cl-suggest-actions">
              <button type="button" className="th-button th-button--light th-button--small" disabled={chosen} aria-label={`${tr("Use this scene")}: ${tr(s.scene.name)}`} onClick={() => onChoose(s)}>{chosen ? tr("Chosen") : tr("Use this scene")}</button>
              {canEdit && <button type="button" className="th-text-button" aria-label={`${tr("Not suitable")}: ${tr(s.scene.name)}`} onClick={() => setRejecting(s)}>{tr("Not suitable")}</button>}
            </div>
          </li>
        );
      })}</ol>
      {!!data?.heldBack.length && <details className="cl-more"><summary>{tr("Not suggested now ({0})", [data.heldBack.length])}</summary><ul className="cl-plain">{data.heldBack.map((h) => <li key={h.scene.id}><strong>{tr(h.scene.name)}</strong><br />{reasonText(h.reason)}</li>)}</ul></details>}
      {count > 0 && <p className="th-fineprint">{tr("These come from fixed rules, not from a clinician or AI. The decision is yours, and what you choose is recorded.")}</p>}
      {editing && <FearProfileDialog patientId={patientId} profile={data?.profile ?? null} onClose={() => setEditing(false)} onSaved={() => { setEditing(false); void reload(); }} />}
      {rejecting && <RejectDialog patientId={patientId} suggestion={rejecting} onClose={() => setRejecting(null)} onDone={(next) => { setData(next); setRejecting(null); }} />}
    </section>
  );
}

function RejectDialog({ patientId, suggestion, onClose, onDone }: { patientId: string; suggestion: SceneSuggestion; onClose: () => void; onDone: (next: Suggestions) => void }) {
  const [reason, setReason] = useState(""); const [busy, setBusy] = useState(false); const [error, setError] = useState("");
  async function submit(event: FormEvent) {
    event.preventDefault(); event.stopPropagation(); setBusy(true); setError("");
    try { onDone(await api<Suggestions>(`/therapist/patients/${patientId}/scene-suggestions/reject`, { body: { sceneId: suggestion.scene.id, ...(reason.trim() ? { reason: reason.trim() } : {}) } })); }
    catch (err) { setError(errorMessage(err)); setBusy(false); }
  }
  return (
    <Dialog title={tr("Not suitable for now?")} onClose={onClose}>
      <form className="cl-form" onSubmit={submit} noValidate>
        <p>{tr("{0} won't be suggested again until the next completed session or a change to the fear profile.", [tr(suggestion.scene.name)])}</p>
        <label className="th-field"><span>{tr("Reason (optional)")}</span><input dir="auto" value={reason} maxLength={500} onChange={(e) => setReason(e.target.value)} /></label>
        <Notice kind="error">{error}</Notice>
        <button className="th-button th-button--primary" disabled={busy}>{busy ? tr("Saving…") : tr("Not suitable")}</button>
        <button type="button" className="th-button th-button--outline" onClick={onClose}>{tr("Go back")}</button>
      </form>
    </Dialog>
  );
}
