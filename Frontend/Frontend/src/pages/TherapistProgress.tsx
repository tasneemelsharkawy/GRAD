import { useState } from "react";
import type { FormEvent } from "react";
import { Link, navigate } from "../lib/router";
import { api, errorMessage, formatDate, formatDateTime, useApi } from "../lib/api";
import type { FeedbackPace, Observation, SessionUser } from "../lib/api";
import { FEEDBACK_PACE, HOMEWORK_CATEGORY, HOMEWORK_STATUS, OBSERVATIONS } from "../lib/clinical";
import type { Gate, GateRule, Homework, Recommendation } from "../lib/clinical";
import { formatSeconds, fromTo, locale, tr } from "../lib/i18n";
import { Chip, ConfirmDialog, Empty, ErrorState, Heading, Loading, Notice, Shell } from "../components/AppShell";
import { Chart, Spark } from "../components/Charts";
import type { Point } from "../components/Charts";
import { Dialog, GateCriteria, RecommendationCard } from "../components/Clinical";
import { stageName } from "../components/Scenes";

type SessionRow = {
  id: string; at: string; scene: { slug: string; name: string } | null; anxietyBefore: number | null; anxietyPeak: number | null; anxietyAfter: number | null; observation: Observation | null; feedbackPace: FeedbackPace | null; feedbackNote: string | null; reportStatus: "DRAFT" | "APPROVED" | null;
  results: { firstSuds: number | null; peakSuds: number | null; lastSuds: number | null; activeSeconds: number; stopRequests: number; cybersickness: string | null; highestLevel: number | null } | null;
};
type SceneStanding = { scene: { id: string; slug: string; name: string }; sessions: number; topLevel: number; highestPassed: number; highestPractised: number; levels: { level: number; visits: number; seconds: number; stopRequests: number; firstPeak: number | null; latestPeak: number | null; latestEnd: number | null }[]; next: Gate | null };
type TimelineItem = { at: string; kind: string; id?: string; params?: Record<string, string | number> };
type Progress = {
  rule: GateRule & { isDefault: boolean }; scenes: SceneStanding[]; sessions: SessionRow[]; timeline: TimelineItem[]; homework: Homework[]; recommendations: Recommendation[];
  weekly: { weekStart: string; sessions: number; homeworkCompleted: number; averagePeak: number | null; averageEnd: number | null; stopRequests: number }[];
  snapshot: { sessions: number; sessionsWithResults: number; activeSeconds: number; firstPeak: number | null; latestPeak: number | null; latestEnd: number | null; stopRequests: number; homeworkAssigned: number; homeworkCompleted: number; homeworkAverageChange: number | null };
};
const short = (iso: string) => new Date(iso).toLocaleDateString(locale(), { day: "numeric", month: "short" });
const signed = (n: number) => `${n > 0 ? "+" : n < 0 ? "−" : ""}${Math.abs(n)}`;
const TABS = [{ id: "journey", label: "Patient progress" }, { id: "practice", label: "Homework" }, { id: "rules", label: "Rules and decisions" }] as const;

/** The patient's "digital twin": where they stand now and how they got there, from session results and real-life practice. */
export function ProgressPage({ user, patientId, search }: { user: SessionUser; patientId: string; search: URLSearchParams }) {
  const patient = useApi<{ patient: { name: string } }>(`/therapist/patients/${patientId}`);
  const { data, error, loading, reload } = useApi<Progress>(`/therapist/patients/${patientId}/progress`);
  const tab = TABS.find((t) => t.id === search.get("tab"))?.id ?? "journey";
  const base = `/therapist/patients/${patientId}/progress`;
  return (
    <Shell user={user} tab="patients" back={`/therapist/patients/${patientId}`}>
      <div className="th-wide">
        <Heading kicker={tr("DIGITAL TWIN")} title={patient.data?.patient.name ?? tr("Patient progress")} actions={<Link className="th-button th-button--primary th-button--small" href={`/therapist/sessions/new?patient=${patientId}`}>{tr("New session")}</Link>}>
          {tr("Built from your sessions and homework with this patient.")}
        </Heading>
        <div className="th-chip-row" role="group" aria-label={tr("Progress sections")}>{TABS.map((t) => <Chip key={t.id} active={t.id === tab} onClick={() => navigate(t.id === "journey" ? base : `${base}?tab=${t.id}`)}>{tr(t.label)}</Chip>)}</div>
        {loading && <Loading />}
        {error && <ErrorState error={error} onRetry={reload} />}
        {data && tab === "journey" && <Journey data={data} patientId={patientId} reload={reload} />}
        {data && tab === "practice" && <PracticeTab data={data} patientId={patientId} reload={reload} />}
        {data && tab === "rules" && <RulesTab data={data} patientId={patientId} reload={reload} />}
      </div>
    </Shell>
  );
}

/* ------------------------------------------------------------------ progress */

function Journey({ data, patientId, reload }: { data: Progress; patientId: string; reload: () => void }) {
  const [scene, setScene] = useState<string | null>(null);
  const s = data.snapshot;
  const pending = data.recommendations.filter((r) => r.status === "PENDING");
  const measured = data.sessions.filter((x) => x.results && (!scene || x.scene?.slug === scene));
  const points: Point[] = measured.map((x) => ({ key: x.id, label: short(x.at), detail: `${formatDate(x.at)}${x.scene ? ` · ${tr(x.scene.name)}` : ""}`, values: { first: x.results!.firstSuds, peak: x.results!.peakSuds, end: x.results!.lastSuds, stops: x.results!.stopRequests } }));
  const weeks: Point[] = data.weekly.map((w) => ({ key: w.weekStart, label: short(w.weekStart), detail: tr("Week of {0}", [formatDate(w.weekStart)]), values: { peak: w.averagePeak, end: w.averageEnd, sessions: w.sessions, homework: w.homeworkCompleted } }));
  const ratedWeeks = weeks.filter((w) => w.values.peak != null);
  return (
    <>
      <dl className="th-stats">
        <div><dt>{tr("SESSIONS")}</dt><dd>{s.sessions}</dd></div>
        <div><dt>{tr("PEAK DISTRESS, FIRST TO LATEST")}</dt><dd>{s.firstPeak == null || s.latestPeak == null ? "—" : fromTo(s.firstPeak, s.latestPeak)}</dd></div>
        <div><dt>{tr("STOP REQUESTS")}</dt><dd>{s.stopRequests}</dd></div>
        <div><dt>{tr("HOMEWORK DONE")}</dt><dd><bdi dir="ltr">{s.homeworkCompleted} / {s.homeworkAssigned}</bdi></dd></div>
      </dl>
      {data.sessions.length === 0 && <Empty>{tr("No completed sessions yet. Progress appears here after the first one.")}</Empty>}
      {data.sessions.length > 0 && s.sessionsWithResults === 0 && <Notice kind="info">{tr("The headset sent no results for these sessions, so there are no charts yet.")}</Notice>}
      {s.sessionsWithResults > 0 && (
        <section className="th-panel th-panel--auto" aria-labelledby="trend-title">
          <div className="th-panel-head"><h2 id="trend-title">{tr("Distress across sessions")}</h2></div>
          {data.scenes.length > 1 && <div className="th-chip-row" role="group" aria-label={tr("Filter by scene")}><Chip active={!scene} onClick={() => setScene(null)}>{tr("All scenes")}</Chip>{data.scenes.map((x) => <Chip key={x.scene.id} active={scene === x.scene.slug} onClick={() => setScene(x.scene.slug)}>{tr(x.scene.name)}</Chip>)}</div>}
          <Chart title={tr("SUDS per session (0–100)")} points={points} max={100} reference={{ value: data.rule.maxEndSuds, label: tr("Target at the end: {0}", [data.rule.maxEndSuds]) }}
            series={[{ key: "peak", label: tr("Peak"), color: 2 }, { key: "end", label: tr("At the end"), color: 1 }]} onSelect={(id) => navigate(`/therapist/sessions/${id}`)} />
          <Chart title={tr("Stop requests per session")} kind="bar" points={points} series={[{ key: "stops", label: tr("Stop requests"), color: 1 }]} />
        </section>
      )}
      {pending.length > 0 && <section id="recommendations" className="th-stack-col"><h2 className="th-section-label">{tr("RECOMMENDATIONS FOR THE NEXT SESSION")}</h2>{pending.map((r) => <RecommendationCard key={r.id} rec={r} onDecided={reload} />)}</section>}
      {ratedWeeks.length > 1 && (
        <section className="th-panel th-panel--auto" aria-labelledby="weeks-title">
          <h2 id="weeks-title">{tr("Progress over the weeks")}</h2>
          <Chart title={tr("Average SUDS per week (0–100)")} points={ratedWeeks} max={100} series={[{ key: "peak", label: tr("Average peak"), color: 2 }, { key: "end", label: tr("Average at the end"), color: 1 }]} />
          <Chart title={tr("Homework completed per week")} kind="bar" points={weeks} series={[{ key: "homework", label: tr("Homework completed"), color: 3 }]} />
        </section>
      )}
      {data.scenes.length > 0 && (
        <section className="th-stack-col" aria-labelledby="levels-title">
          <h2 id="levels-title" className="th-section-label">{tr("EXPOSURE LEVELS BY SCENE")}</h2>
          {data.scenes.map((x) => <SceneLadder key={x.scene.id} standing={x} patientId={patientId} hasPending={pending.some((r) => r.scene.id === x.scene.id)} reload={reload} />)}
        </section>
      )}
      <Timeline data={data} />
    </>
  );
}

function SceneLadder({ standing: x, patientId, hasPending, reload }: { standing: SceneStanding; patientId: string; hasPending: boolean; reload: () => unknown }) {
  const [busy, setBusy] = useState(false); const [error, setError] = useState("");
  async function suggest() {
    setBusy(true); setError("");
    try { await api(`/therapist/patients/${patientId}/recommendations`, { body: { sceneId: x.scene.id } }); await reload(); requestAnimationFrame(() => document.getElementById("recommendations")?.scrollIntoView({ behavior: "smooth" })); } catch (err) { setError(errorMessage(err)); } finally { setBusy(false); }
  }
  return (
    <section className="th-panel th-panel--auto">
      <div className="th-panel-head"><h3 className="cl-title">{tr(x.scene.name)}</h3><span className="th-tag">{tr("Completed up to level {0} of {1}", [x.highestPassed, x.topLevel])}</span></div>
      <ol className="cl-ladder" aria-hidden="true">
        {Array.from({ length: x.topLevel }, (_, i) => i + 1).map((n) => { const l = x.levels.find((v) => v.level === n); return <li key={n} className={n <= x.highestPassed ? "is-passed" : l ? "is-practised" : n === x.next?.targetLevel ? "is-next" : ""}><b>{n}</b></li>; })}
      </ol>
      <p className="cl-key" aria-hidden="true"><span className="is-passed">{tr("Criteria met")}</span><span className="is-practised">{tr("Practised")}</span><span className="is-next">{tr("Next")}</span></p>
      {x.levels.length > 0 && (
        <div className="cl-scroll"><table className="cl-table">
          <thead><tr><th scope="col">{tr("Level")}</th><th scope="col">{tr("Visits")}</th><th scope="col">{tr("Time")}</th><th scope="col">{tr("Peak SUDS, first to latest")}</th><th scope="col">{tr("Latest at the end")}</th><th scope="col">{tr("Stop requests")}</th></tr></thead>
          <tbody>{x.levels.map((l) => <tr key={l.level}><th scope="row">{l.level}{stageName(x.scene.slug, l.level) && <small>{tr(stageName(x.scene.slug, l.level)!)}</small>}</th><td>{l.visits}</td><td>{formatSeconds(l.seconds)}</td><td>{l.firstPeak == null || l.latestPeak == null ? "—" : l.visits > 1 ? fromTo(l.firstPeak, l.latestPeak) : l.latestPeak}</td><td>{l.latestEnd ?? "—"}</td><td>{l.stopRequests}</td></tr>)}</tbody>
        </table></div>
      )}
      {x.next && x.next.targetLevel <= x.topLevel && <div><h4 className="th-subtitle">{x.next.allowed ? tr("Level {0} is open", [x.next.targetLevel]) : tr("What level {0} still needs", [x.next.targetLevel])}</h4>{x.next.criteria.length > 0 && <GateCriteria gate={x.next} />}</div>}
      <Notice kind="error">{error}</Notice>
      {x.levels.length > 0 && !hasPending && <button type="button" className="th-button th-button--light th-button--small" disabled={busy} onClick={suggest}>{busy ? tr("Working…") : tr("Suggest the next step")}</button>}
    </section>
  );
}

const TIMELINE_LABEL: Record<string, string> = {
  "therapy.started": "Therapy started", "session.completed": "VR session", "level.reached": "New level reached", "homework.completed": "Real-life practice completed",
  "recommendation.approved": "You approved a plan", "recommendation.modified": "You changed and approved a plan", "recommendation.rejected": "You rejected a plan",
};
function Timeline({ data }: { data: Progress }) {
  const [all, setAll] = useState(false);
  const items = all ? data.timeline : data.timeline.slice(0, 12);
  const detail = ({ kind, params: p }: TimelineItem) => {
    if (!p) return "";
    if (kind === "session.completed") return [p.scene && tr(String(p.scene)), p.level && tr("Level {0}", [p.level]), p.peak != null && tr("Peak SUDS {0}", [p.peak]), p.end != null && tr("At the end {0}", [p.end]), Number(p.stops) > 0 && tr("Stop requests: {0}", [p.stops])].filter(Boolean).join(" · ");
    if (kind === "homework.completed") return `${p.title}${p.before != null && p.after != null ? ` · ${tr("SUDS {0}", [fromTo(p.before, p.after)])}` : ""}`;
    return [p.scene && tr(String(p.scene)), p.level && tr("Level {0}", [p.level])].filter(Boolean).join(" · ");
  };
  return (
    <section className="th-panel th-panel--auto" aria-labelledby="journey-title">
      <h2 id="journey-title">{tr("Therapy journey")}</h2>
      <ol className="cl-timeline">{items.map((x, i) => (
        <li key={i} className={`is-${x.kind.split(".")[0]}`}>
          <time dateTime={x.at}>{formatDate(x.at)}</time>
          <div><strong>{x.kind === "session.completed" ? <Link href={`/therapist/sessions/${x.id}`}>{tr(TIMELINE_LABEL[x.kind]!)}</Link> : tr(TIMELINE_LABEL[x.kind] ?? x.kind)}</strong><span dir="auto">{detail(x)}</span></div>
        </li>
      ))}</ol>
      {data.timeline.length > 12 && <button type="button" className="th-text-button" onClick={() => setAll(!all)}>{all ? tr("Show less") : tr("Show the whole journey ({0})", [data.timeline.length])}</button>}
    </section>
  );
}

/* ------------------------------------------------------------------ homework */

const TEMPLATES: { category: Homework["category"]; title: string; instructions: string }[] = [
  { category: "REAL_WORLD", title: "Visit a pool and watch the water", instructions: "Go to a pool with someone you trust. Stay well back from the edge and watch the water for 10 minutes. You don't have to go closer." },
  { category: "BREATHING", title: "Slow breathing, once a day", instructions: "Open Exercises and follow the breathing guide for 3 minutes, at a time when you feel calm." },
  { category: "GROUNDING", title: "5-4-3-2-1 grounding", instructions: "When you notice anxiety, open Exercises and go through the five steps slowly." },
];
function PracticeTab({ data, patientId, reload }: { data: Progress; patientId: string; reload: () => void }) {
  const [editing, setEditing] = useState<Homework | "new" | null>(null);
  const [cancelling, setCancelling] = useState<Homework | null>(null); const [busy, setBusy] = useState(false); const [error, setError] = useState("");
  const rated = data.homework.filter((h) => h.status === "COMPLETED" && h.preSuds != null && h.postSuds != null).slice().reverse();
  const average = data.snapshot.homeworkAverageChange;
  async function cancel() {
    if (!cancelling) return;
    setBusy(true); setError("");
    try { await api(`/therapist/homework/${cancelling.id}/cancel`, { method: "POST" }); reload(); } catch (err) { setError(errorMessage(err)); } finally { setBusy(false); setCancelling(null); }
  }
  return (
    <>
      <div className="th-toolbar"><h2 className="th-section-label">{tr("REAL-LIFE PRACTICE")}</h2><button type="button" className="th-button th-button--primary th-button--small" onClick={() => setEditing("new")}>{tr("Assign homework")}</button></div>
      <Notice kind="error">{error}</Notice>
      {rated.length > 0 && (
        <section className="th-panel th-panel--auto">
          <div className="th-panel-head"><h2>{tr("Distress before and after practice")}</h2>{average != null && <span className="th-tag">{tr("Average change {0}", [signed(average)])}</span>}</div>
          <Chart title={tr("SUDS per homework task (0–100)")} max={100} points={rated.map((h) => ({ key: h.id, label: short(h.completedAt!), detail: `${formatDate(h.completedAt!)} · ${h.title}`, values: { before: h.preSuds, after: h.postSuds } }))}
            series={[{ key: "before", label: tr("Before"), color: 2 }, { key: "after", label: tr("After"), color: 1 }]} />
        </section>
      )}
      {data.homework.length === 0 && <Empty>{tr("No homework yet. Assign a task to help the patient practise between sessions.")}</Empty>}
      <ul className="th-stack">{data.homework.map((h) => (
        <li key={h.id} className="th-card cl-task">
          <div className="th-appointment-head"><h3 dir="auto">{h.title}</h3><span className={`th-status th-status--${h.status.toLowerCase()}`}>{h.overdue ? tr("Overdue") : tr(HOMEWORK_STATUS[h.status])}</span></div>
          <p className="th-muted">{tr(HOMEWORK_CATEGORY[h.category])}{h.dueAt ? ` · ${tr("Due {0}", [formatDateTime(h.dueAt)])}` : ""}{h.completedAt ? ` · ${tr("Completed {0}", [formatDate(h.completedAt)])}` : ""}</p>
          <p className="th-message-text" dir="auto">{h.instructions}</p>
          {(h.preSuds != null || h.expectation) && (
            <dl className="th-kv">
              <div><dt>{tr("SUDS before")}</dt><dd>{h.preSuds ?? "—"}</dd></div><div><dt>{tr("SUDS after")}</dt><dd>{h.postSuds ?? "—"}</dd></div>
              <div className="th-span"><dt>{tr("What the patient expected")}</dt><dd dir="auto">{h.expectation ?? "—"}</dd></div><div className="th-span"><dt>{tr("What really happened")}</dt><dd dir="auto">{h.actualOutcome ?? "—"}</dd></div>
            </dl>
          )}
          {(h.status === "ASSIGNED" || h.status === "IN_PROGRESS") && <div className="th-actions">{h.status === "ASSIGNED" && <button type="button" className="th-chip" onClick={() => setEditing(h)}>{tr("Edit")}</button>}<button type="button" className="th-chip is-muted" onClick={() => setCancelling(h)}>{tr("Cancel task")}</button></div>}
        </li>
      ))}</ul>
      {editing && <TaskDialog patientId={patientId} task={editing === "new" ? null : editing} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); reload(); }} />}
      {cancelling && <ConfirmDialog title={tr("Cancel this task?")} confirmLabel={tr("Yes, cancel task")} busy={busy} onCancel={() => setCancelling(null)} onConfirm={cancel}>{tr("The patient will be notified that they no longer need to do it.")}</ConfirmDialog>}
    </>
  );
}

function TaskDialog({ patientId, task, onClose, onSaved }: { patientId: string; task: Homework | null; onClose: () => void; onSaved: () => void }) {
  const local = (iso: string) => { const d = new Date(iso); return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16); };
  const [form, setForm] = useState({ category: task?.category ?? "REAL_WORLD", title: task?.title ?? "", instructions: task?.instructions ?? "", dueAt: task?.dueAt ? local(task.dueAt) : "" });
  const [busy, setBusy] = useState(false); const [error, setError] = useState("");
  async function submit(event: FormEvent) {
    event.preventDefault(); setError("");
    if (form.title.trim().length < 3) { setError(tr("Give the task a title.")); return; }
    if (form.instructions.trim().length < 5) { setError(tr("Write what the patient should do.")); return; }
    const due = form.dueAt ? new Date(form.dueAt) : null;
    if (due && due < new Date() && form.dueAt !== (task?.dueAt ? local(task.dueAt) : "")) { setError(tr("Choose a deadline in the future")); return; }
    setBusy(true);
    try {
      const unchanged = task && form.dueAt === (task.dueAt ? local(task.dueAt) : "");
      const body = { category: form.category, title: form.title.trim(), instructions: form.instructions.trim(), ...(unchanged ? {} : { dueAt: due?.toISOString() ?? null }) };
      await api(task ? `/therapist/homework/${task.id}` : `/therapist/patients/${patientId}/homework`, { method: task ? "PATCH" : "POST", body });
      onSaved();
    } catch (err) { setError(errorMessage(err)); setBusy(false); }
  }
  return (
    <Dialog title={task ? tr("Edit homework") : tr("Assign homework")} onClose={onClose}>
      <form className="cl-form" onSubmit={submit} noValidate>
        {!task && <div><p className="th-subtitle">{tr("Start from an example")}</p><div className="th-chip-row">{TEMPLATES.map((x) => <button key={x.title} type="button" className="th-chip" onClick={() => setForm({ ...form, category: x.category, title: tr(x.title), instructions: tr(x.instructions) })}>{tr(HOMEWORK_CATEGORY[x.category])}</button>)}</div></div>}
        <label className="th-field"><span>{tr("Type")}</span><select className="th-select" value={form.category} onChange={(e) => setForm({ ...form, category: e.target.value as Homework["category"] })}>{(Object.keys(HOMEWORK_CATEGORY) as Homework["category"][]).map((c) => <option key={c} value={c}>{tr(HOMEWORK_CATEGORY[c])}</option>)}</select></label>
        <label className="th-field"><span>{tr("Task")}</span><input dir="auto" value={form.title} maxLength={120} onChange={(e) => setForm({ ...form, title: e.target.value })} /></label>
        <label className="th-field"><span>{tr("Instructions for the patient")}</span><textarea dir="auto" className="th-textarea" rows={4} maxLength={3000} value={form.instructions} onChange={(e) => setForm({ ...form, instructions: e.target.value })} /></label>
        <label className="th-field"><span>{tr("Deadline (optional)")}</span><input type="datetime-local" value={form.dueAt} onChange={(e) => setForm({ ...form, dueAt: e.target.value })} /></label>
        {form.category === "REAL_WORLD" && <p className="th-fineprint">{tr("Near water, ask the patient never to practise alone. They see this reminder too.")}</p>}
        <Notice kind="error">{error}</Notice>
        <button className="th-button th-button--primary" disabled={busy}>{busy ? tr("Saving…") : task ? tr("Save changes") : tr("Assign")}</button>
        <button type="button" className="th-button th-button--outline" onClick={onClose}>{tr("Go back")}</button>
      </form>
    </Dialog>
  );
}

/* ------------------------------------------------------------------ rules and decisions */

const RULE_FIELDS: { key: Exclude<keyof GateRule, "levelCeiling">; label: string; hint: string; min: number; max: number }[] = [
  { key: "maxEndSuds", label: "Distress at the end, at most", hint: "SUDS 0–100, at the end of the level", min: 0, max: 100 },
  { key: "maxPeakSuds", label: "Peak distress, at most", hint: "SUDS 0–100, at any time in the level", min: 0, max: 100 },
  { key: "minStageSeconds", label: "Time at the level, at least", hint: "Seconds of active exposure", min: 0, max: 3600 },
  { key: "minSuccessfulVisits", label: "Successful sessions needed", hint: "Sessions that meet these criteria", min: 1, max: 10 },
  { key: "maxStopRequests", label: "Stop requests, at most", hint: "Per session, at the level", min: 0, max: 10 },
  { key: "maxLevelJump", label: "Levels to move up at once, at most", hint: "1 means one level at a time", min: 1, max: 3 },
];
type DecisionEntry = { id: string; action: string; reason: string | null; metadata: { level?: number; proposedLevel?: number; direction?: Recommendation["direction"]; at?: string } | null; createdAt: string };
const DECISION_LABEL: Record<string, string> = {
  "gate.overridden": "Level criteria overridden", "gate.rule_changed": "Level criteria changed", "recommendation.created": "New recommendation requested", "recommendation.approved": "Recommendation approved", "recommendation.modified": "Recommendation changed and approved",
  "recommendation.rejected": "Recommendation rejected", "recommendation.applied": "Approved plan used in a session", "command.sent": "Scene change sent to the headset", "command.proposed": "Scene change proposed by the assistant", "command.approved": "Assistant's scene change approved",
  "command.modified": "Assistant's scene change adjusted and approved", "command.rejected": "Assistant's scene change rejected", "report.approved": "Session report approved",
  "suggestion.accepted": "Suggested scene used", "suggestion.other_scene": "Another scene chosen instead of the suggested ones", "suggestion.rejected": "Suggested scene marked as not suitable", "fear_profile.saved": "Fear profile saved",
};
function RulesTab({ data, patientId, reload }: { data: Progress; patientId: string; reload: () => void }) {
  const log = useApi<{ decisions: DecisionEntry[] }>(`/therapist/patients/${patientId}/decisions`);
  const { isDefault, ...rule } = data.rule;
  const [form, setForm] = useState<Record<string, string>>(Object.fromEntries(Object.entries(rule).map(([k, v]) => [k, v == null ? "" : String(v)])));
  const [reason, setReason] = useState(""); const [busy, setBusy] = useState(false); const [message, setMessage] = useState<{ kind: "error" | "success"; text: string } | null>(null);
  async function save(event: FormEvent) {
    event.preventDefault(); setMessage(null);
    const bad = RULE_FIELDS.find((f) => { const n = Number(form[f.key]); return form[f.key]!.trim() === "" || !Number.isInteger(n) || n < f.min || n > f.max; });
    if (bad) { setMessage({ kind: "error", text: tr("{0} must be between {1} and {2}.", [tr(bad.label), bad.min, bad.max]) }); return; }
    setBusy(true);
    try {
      await api(`/therapist/patients/${patientId}/gate-rule`, { method: "PUT", body: { ...Object.fromEntries(RULE_FIELDS.map((f) => [f.key, Number(form[f.key])])), levelCeiling: form.levelCeiling ? Number(form.levelCeiling) : null, ...(reason.trim() ? { reason: reason.trim() } : {}) } });
      setReason(""); setMessage({ kind: "success", text: tr("The criteria were saved. They apply from the next decision.") }); reload(); void log.reload();
    } catch (err) { setMessage({ kind: "error", text: errorMessage(err) }); } finally { setBusy(false); }
  }
  return (
    <div className="th-columns th-columns--even">
      <form className="th-panel th-panel--auto" onSubmit={save} noValidate>
        <div className="th-panel-head"><h2>{tr("When the next level opens")}</h2><span className="th-tag">{isDefault ? tr("Starting values") : tr("Personalised")}</span></div>
        <p className="th-muted">{tr("A level opens when the one before it meets all of these. You can still go further with a recorded reason. The starting values are rules of thumb, not validated thresholds: adjust them for this patient.")}</p>
        {RULE_FIELDS.map((f) => <label key={f.key} className="th-field cl-rule"><span>{tr(f.label)}<small>{tr(f.hint)}</small></span><input type="number" inputMode="numeric" min={f.min} max={f.max} value={form[f.key]} onChange={(e) => { setForm({ ...form, [f.key]: e.target.value }); setMessage(null); }} /></label>)}
        <label className="th-field cl-rule"><span>{tr("Highest level allowed")}<small>{tr("A fixed limit for this patient")}</small></span><select className="th-select" value={form.levelCeiling} onChange={(e) => setForm({ ...form, levelCeiling: e.target.value })}><option value="">{tr("No limit")}</option>{Array.from({ length: 11 }, (_, i) => <option key={i} value={i + 1}>{i + 1}</option>)}</select></label>
        <label className="th-field"><span>{tr("Reason for the change (optional)")}</span><input value={reason} maxLength={1000} onChange={(e) => setReason(e.target.value)} /></label>
        {message && <Notice kind={message.kind}>{message.text}</Notice>}
        <button className="th-button th-button--light" disabled={busy}>{busy ? tr("Saving…") : tr("Save criteria")}</button>
      </form>
      <section className="th-panel th-panel--auto" aria-labelledby="log-title">
        <h2 id="log-title">{tr("Decision log")}</h2>
        <p className="th-muted">{tr("Your decisions about this patient. Entries can't be edited or deleted.")}</p>
        {log.loading && <Loading />}
        {log.error && <ErrorState error={log.error} onRetry={log.reload} />}
        {log.data?.decisions.length === 0 && <p className="th-empty">{tr("No decisions yet.")}</p>}
        <ol className="cl-log">{log.data?.decisions.map((d) => (
          <li key={d.id} className={d.action === "gate.overridden" ? "is-override" : ""}><div><strong>{tr(DECISION_LABEL[d.action] ?? d.action)}</strong>{(d.metadata?.level ?? d.metadata?.proposedLevel) != null && <span>{tr("Level {0}", [d.metadata?.level ?? d.metadata?.proposedLevel])}</span>}</div>{d.reason && <p dir="auto">{d.reason}</p>}<time dateTime={d.createdAt}>{formatDateTime(d.createdAt)}</time></li>
        ))}</ol>
      </section>
    </div>
  );
}

/* ------------------------------------------------------------------ approvals */

type Approvals = {
  recommendations: Recommendation[]; recent: Recommendation[];
  reports: { id: string; sessionId: string; createdAt: string; editedAt: string | null; endedAt: string | null; scene: { slug: string; name: string } | null; patient: { id: string; name: string } }[];
  commands: { id: string; sessionId: string; instruction: string | null; createdAt: string; patient: { id: string; name: string } }[];
};
export function ApprovalsPage({ user }: { user: SessionUser }) {
  const { data, error, loading, reload } = useApi<Approvals>("/therapist/approvals");
  const nothing = data && !data.recommendations.length && !data.reports.length && !data.commands.length;
  return (
    <Shell user={user} tab="approvals">
      <div className="th-wide">
        <Heading kicker={tr("YOUR DECISIONS")} title={tr("Approvals")}>{tr("Proposals wait here until you decide. Nothing reaches a plan, a record or a headset without your approval.")}</Heading>
        {loading && <Loading />}
        {error && <ErrorState error={error} onRetry={reload} />}
        {nothing && <Empty>{tr("Nothing is waiting for you.")}</Empty>}
        {data && data.commands.length > 0 && <section><h2 className="th-section-label">{tr("LIVE SCENE CHANGES")}</h2><ul className="th-rows">{data.commands.map((c) => <li key={c.id}><Link className="th-row th-row--link" href={`/therapist/sessions/${c.sessionId}`}><div><strong>{c.patient.name}</strong><span dir="auto">{c.instruction}</span></div><span className="th-chip is-active">{tr("Decide in the session")}</span></Link></li>)}</ul></section>}
        {data && data.reports.length > 0 && <section><h2 className="th-section-label">{tr("SESSION REPORTS")}</h2><ul className="th-rows">{data.reports.map((r) => <li key={r.id}><Link className="th-row th-row--link" href={`/therapist/sessions/${r.sessionId}#report-title`}><div><strong>{r.patient.name}</strong><span>{r.scene ? `${tr(r.scene.name)} · ` : ""}{formatDateTime(r.endedAt ?? r.createdAt)}</span></div><span className="th-chip is-active">{tr("Review draft")}</span></Link></li>)}</ul></section>}
        {data && data.recommendations.length > 0 && <section className="th-stack-col"><h2 className="th-section-label">{tr("RECOMMENDATIONS FOR THE NEXT SESSION")}</h2>{data.recommendations.map((r) => <RecommendationCard key={r.id} rec={r} onDecided={reload} showPatient />)}</section>}
        {data && data.recent.length > 0 && <details className="cl-more"><summary>{tr("Recent decisions ({0})", [data.recent.length])}</summary><div className="th-stack-col">{data.recent.map((r) => <RecommendationCard key={r.id} rec={r} onDecided={reload} showPatient />)}</div></details>}
      </div>
    </Shell>
  );
}

/* ------------------------------------------------------------------ dashboard */

export type PatientProgressRow = { patientId: string; name: string; completedSessions: number; lastSessionAt: string | null; peaks: number[]; peakChange: number | null; highestLevel: number | null; lastStopRequests: number; homeworkDone: number; homeworkOpen: number };
/** One line per patient on the therapist's dashboard. */
export function PatientProgressPanel({ rows }: { rows: PatientProgressRow[] }) {
  return (
    <section className="th-panel th-panel--auto" aria-labelledby="patients-progress-title">
      <div className="th-panel-head"><h2 id="patients-progress-title">{tr("Patient progress")}</h2><Link className="th-chip" href="/therapist/patients">{tr("All patients")}</Link></div>
      {rows.length === 0 && <p className="th-empty">{tr("Your patients' progress appears here once they accept your request.")}</p>}
      <ul className="th-rows">{rows.map((p) => (
        <li key={p.patientId}><Link className="th-row th-row--link cl-progress-row" href={`/therapist/patients/${p.patientId}/progress`}>
          <div><strong>{p.name}</strong><span>{[tr("Sessions: {0}", [p.completedSessions]), p.highestLevel != null && tr("Level {0}", [p.highestLevel]), p.homeworkOpen + p.homeworkDone > 0 && tr("Homework: {0}", [`${p.homeworkDone}/${p.homeworkOpen + p.homeworkDone}`]), p.lastStopRequests > 0 && tr("Stopped in the last session")].filter(Boolean).join(" · ")}</span></div>
          <Spark values={p.peaks} label={tr("Peak distress per session: {0}", [p.peaks.join(", ")])} />
          <span className="cl-change">{p.peakChange == null ? "—" : <><b dir="ltr">{signed(p.peakChange)}</b><small>{tr("peak SUDS")}</small></>}</span>
        </Link></li>
      ))}</ul>
    </section>
  );
}
