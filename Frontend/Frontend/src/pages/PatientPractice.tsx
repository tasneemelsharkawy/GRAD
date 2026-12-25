import { useEffect, useRef, useState } from "react";
import type { FormEvent, ReactNode } from "react";
import { Link } from "../lib/router";
import { api, errorMessage, formatDate, formatDateTime, useApi } from "../lib/api";
import type { SessionUser } from "../lib/api";
import { HOMEWORK_CATEGORY, HOMEWORK_STATUS } from "../lib/clinical";
import type { Homework } from "../lib/clinical";
import { fromTo, tr } from "../lib/i18n";
import { CrisisHelp } from "../components/Review";
import { Empty, ErrorState, Heading, Loading, Notice, Shell } from "../components/AppShell";
import "../styles/clinical.css";

export const isOpen = (h: Homework) => h.status === "ASSIGNED" || h.status === "IN_PROGRESS";

export function HomeworkList({ tasks }: { tasks: Homework[] }) {
  return (
    <ul className="th-stack">{tasks.map((h) => (
      <li key={h.id}><Link className="th-card th-appointment cl-task" href={`/patient/homework/${h.id}`}>
        <div className="th-appointment-head"><h3 dir="auto">{h.title}</h3><span className={`th-status th-status--${h.status.toLowerCase()}`}>{h.overdue ? tr("Overdue") : tr(HOMEWORK_STATUS[h.status])}</span></div>
        <p className="th-muted">{tr(HOMEWORK_CATEGORY[h.category])}{h.status === "COMPLETED" && h.completedAt ? ` · ${tr("Completed {0}", [formatDate(h.completedAt)])}` : h.dueAt ? ` · ${tr("Due {0}", [formatDateTime(h.dueAt)])}` : ""}{h.status === "COMPLETED" && h.preSuds != null && h.postSuds != null ? ` · ${tr("Distress {0}", [fromTo(h.preSuds, h.postSuds)])}` : ""}</p>
      </Link></li>
    ))}</ul>
  );
}

export function PracticePage({ user }: { user: SessionUser }) {
  const { data, error, loading, reload } = useApi<{ tasks: Homework[] }>("/patient/homework");
  const open = data?.tasks.filter(isOpen) ?? [], done = data?.tasks.filter((h) => h.status === "COMPLETED").sort((a, b) => b.completedAt!.localeCompare(a.completedAt!)) ?? [];
  return (
    <Shell user={user} tab="practice">
      <div className="th-narrow th-narrow--wide">
        <Heading kicker={tr("PRACTICE")} title={tr("Between sessions")}>{tr("Small steps your therapist chose for you, and exercises you can use at any time.")}</Heading>
        <div className="cl-exercises">
          <Link className="th-card cl-exercise" href="/patient/exercises/breathing"><strong>{tr("Slow breathing")}</strong><span>{tr("Follow a calm rhythm for a few minutes")}</span></Link>
          <Link className="th-card cl-exercise" href="/patient/exercises/grounding"><strong>{tr("5-4-3-2-1 grounding")}</strong><span>{tr("Come back to the here and now")}</span></Link>
        </div>
        <h2 className="th-section-label">{tr("YOUR TASKS")}</h2>
        {loading && <Loading />}
        {error && <ErrorState error={error} onRetry={reload} />}
        {data && open.length === 0 && <Empty>{tr("No open tasks. Your therapist can give you tasks to practise between sessions.")}</Empty>}
        <HomeworkList tasks={open} />
        {done.length > 0 && <><h2 className="th-section-label">{tr("COMPLETED")}</h2><HomeworkList tasks={done} /></>}
      </div>
    </Shell>
  );
}

/** A 0-100 distress scale that works well with a thumb. Nothing is chosen until the patient touches it. */
function SudsInput({ value, onChange, label }: { value: number | null; onChange: (v: number) => void; label: string }) {
  const word = value == null ? tr("Move the slider to choose") : value <= 20 ? tr("Calm") : value <= 40 ? tr("A little uneasy") : value <= 60 ? tr("Uncomfortable") : value <= 80 ? tr("Very anxious") : tr("The strongest I can imagine");
  return (
    <div className={`cl-suds${value == null ? " is-empty" : ""}`}>
      <p className="cl-suds-value" aria-hidden="true"><b>{value ?? "–"}</b><span>{word}</span></p>
      <input type="range" min={0} max={100} step={5} value={value ?? 50} aria-label={label} aria-valuetext={value == null ? word : `${value}, ${word}`}
        onChange={(e) => onChange(Number(e.target.value))} onPointerUp={(e) => onChange(Number(e.currentTarget.value))} onKeyDown={(e) => { if (value == null && (e.key === " " || e.key === "Enter")) onChange(50); }} />
      <p className="cl-suds-ends" aria-hidden="true"><span>{tr("0 · calm")}</span><span>{tr("100 · strongest")}</span></p>
    </div>
  );
}

export function HomeworkPage({ user, id }: { user: SessionUser; id: string }) {
  const { data, error, loading, reload, setData } = useApi<{ task: Homework }>(`/patient/homework/${id}`);
  const [suds, setSuds] = useState<number | null>(null); const [text, setText] = useState(""); const [busy, setBusy] = useState(false); const [failed, setFailed] = useState("");
  const h = data?.task;
  async function submit(event: FormEvent) {
    event.preventDefault(); setFailed("");
    if (suds == null) { setFailed(tr("Choose a number on the scale first.")); return; }
    setBusy(true);
    try {
      const starting = h!.status === "ASSIGNED";
      setData(await api(`/patient/homework/${id}/${starting ? "start" : "complete"}`, { body: starting ? { preSuds: suds, ...(text.trim() ? { expectation: text.trim() } : {}) } : { postSuds: suds, ...(text.trim() ? { actualOutcome: text.trim() } : {}) } }));
      setSuds(null); setText(""); window.scrollTo(0, 0);
    } catch (err) { setFailed(errorMessage(err)); } finally { setBusy(false); }
  }
  return (
    <Shell user={user} tab="practice" back="/patient/homework">
      <div className="th-narrow th-narrow--wide">
        {loading && <Loading />}
        {error && <ErrorState error={error} onRetry={reload} />}
        {h && (
          <>
            <Heading kicker={tr(HOMEWORK_CATEGORY[h.category])} title={h.title} actions={<span className={`th-status th-status--${h.status.toLowerCase()}`}>{h.overdue ? tr("Overdue") : tr(HOMEWORK_STATUS[h.status])}</span>}>
              {tr("From {0}", [h.therapistName])}{h.status === "COMPLETED" && h.completedAt ? ` · ${tr("Completed {0}", [formatDate(h.completedAt)])}` : h.dueAt ? ` · ${tr("Due {0}", [formatDateTime(h.dueAt)])}` : ""}
            </Heading>
            <CrisisHelp watch={h.status} />
            <section className="th-card"><h2 className="th-section-label">{tr("WHAT TO DO")}</h2><p className="th-message-text cl-instructions" dir="auto">{h.instructions}</p>
              {h.category === "BREATHING" && <Link className="th-button th-button--light" href="/patient/exercises/breathing">{tr("Open the breathing exercise")}</Link>}
              {h.category === "GROUNDING" && <Link className="th-button th-button--light" href="/patient/exercises/grounding">{tr("Open the grounding exercise")}</Link>}
            </section>
            {isOpen(h) && h.category === "REAL_WORLD" && <Notice kind="info">{tr("Never practise in or near water alone. You can stop at any time: stopping is not a failure. If you are in danger, call your local emergency number.")}</Notice>}
            {isOpen(h) && (
              <form key={h.status} className="th-panel th-panel--auto" onSubmit={submit}>
                <span className="th-kicker">{h.status === "ASSIGNED" ? tr("STEP 1 OF 2 · BEFORE") : tr("STEP 2 OF 2 · AFTER")}</span>
                <h2>{h.status === "ASSIGNED" ? tr("How strong is your distress now?") : tr("How strong is your distress after it?")}</h2>
                <SudsInput label={h.status === "ASSIGNED" ? tr("Distress before the task, 0 to 100") : tr("Distress after the task, 0 to 100")} value={suds} onChange={setSuds} />
                {h.status === "IN_PROGRESS" && h.expectation && <p className="th-note" dir="auto"><strong>{tr("You expected:")}</strong> {h.expectation}</p>}
                <label className="th-field"><span>{h.status === "ASSIGNED" ? tr("What do you expect will happen? (optional)") : tr("What really happened? (optional)")}</span>
                  <textarea className="th-textarea" dir="auto" rows={4} maxLength={h.status === "ASSIGNED" ? 1000 : 2000} value={text} onChange={(e) => setText(e.target.value)} /></label>
                <Notice kind="error">{failed}</Notice>
                <button className="th-button th-button--primary" disabled={busy}>{busy ? tr("Saving…") : h.status === "ASSIGNED" ? tr("Start the task") : tr("Finish the task")}</button>
                <p className="th-fineprint">{h.status === "ASSIGNED" ? tr("Then do the task and come back here to finish it. Your therapist sees your answers.") : tr("Your therapist sees your answers.")}</p>
              </form>
            )}
            {h.status === "COMPLETED" && (
              <section className="th-panel th-panel--auto"><h2>{tr("You did it")}</h2>
                <dl className="th-stats th-stats--inline"><div><dt>{tr("BEFORE")}</dt><dd>{h.preSuds}</dd></div><div><dt>{tr("AFTER")}</dt><dd>{h.postSuds}</dd></div></dl>
                <dl className="th-kv"><div className="th-span"><dt>{tr("You expected:")}</dt><dd dir="auto">{h.expectation ?? "—"}</dd></div><div className="th-span"><dt>{tr("What really happened:")}</dt><dd dir="auto">{h.actualOutcome ?? "—"}</dd></div></dl>
                <p className="th-muted">{tr("Your therapist can see this and will talk about it with you.")}</p></section>
            )}
          </>
        )}
      </div>
    </Shell>
  );
}

/* ------------------------------------------------------------------ exercises */

function ExerciseShell({ user, title, children, intro }: { user: SessionUser; title: string; intro: string; children: ReactNode }) {
  return <Shell user={user} tab="practice" back="/patient/homework"><div className="th-narrow th-narrow--wide cl-exercise-page"><Heading kicker={tr("EXERCISE")} title={title}>{intro}</Heading>{children}</div></Shell>;
}

const RHYTHMS = [
  { id: "even", label: "Even: in 5, out 5", phases: [["Breathe in", 5], ["Breathe out", 5]] },
  { id: "long", label: "Long out: in 4, out 6", phases: [["Breathe in", 4], ["Breathe out", 6]] },
  { id: "box", label: "Box: 4, 4, 4, 4", phases: [["Breathe in", 4], ["Hold", 4], ["Breathe out", 4], ["Hold", 4]] },
] as const;
export function BreathingPage({ user }: { user: SessionUser }) {
  const [rhythmId, setRhythm] = useState<(typeof RHYTHMS)[number]["id"]>("long"); const [minutes, setMinutes] = useState(3);
  const [elapsed, setElapsed] = useState<number | null>(null); const [done, setDone] = useState(false);
  const started = useRef(0);
  const running = elapsed != null;
  const phases = RHYTHMS.find((r) => r.id === rhythmId)!.phases as readonly (readonly [string, number])[];
  useEffect(() => {
    if (!running) return;
    const timer = window.setInterval(() => {
      const now = (Date.now() - started.current) / 1000; // from the clock, so a slow phone doesn't drift
      if (now >= minutes * 60) { setElapsed(null); setDone(true); } else setElapsed(now);
    }, 200);
    return () => window.clearInterval(timer);
  }, [running, minutes]);
  let phase = phases[0]!, index = 0, left = phase[1];
  if (elapsed != null) {
    let t = elapsed % phases.reduce((sum, p) => sum + p[1], 0);
    for (const [i, p] of phases.entries()) { if (t < p[1]) { phase = p; index = i; left = Math.ceil(p[1] - t); break; } t -= p[1]; }
  }
  const large = running && (phase[0] === "Breathe in" || (phase[0] === "Hold" && index === 1));
  const remaining = running ? Math.ceil(minutes * 60 - elapsed) : minutes * 60;
  return (
    <ExerciseShell user={user} title={tr("Slow breathing")} intro={tr("Sit comfortably. Breathe through your nose if you can, and let your shoulders drop.")}>
      <div className="cl-breath"><div className={`cl-breath-circle${large ? " is-large" : ""}`} style={{ transitionDuration: `${running ? phase[1] : 1}s` }} aria-hidden="true" />
        <div className="cl-breath-text"><strong role="status">{running ? tr(phase[0]) : done ? tr("Well done") : tr("Ready?")}</strong>{running && <span aria-hidden="true">{left}</span>}</div></div>
      <p className="th-center th-muted" dir="ltr" aria-label={tr("Time left")}>{Math.floor(remaining / 60)}:{String(remaining % 60).padStart(2, "0")}</p>
      {!running && <>
        <div className="th-segmented" role="radiogroup" aria-label={tr("Rhythm")}>{RHYTHMS.map((r) => <button key={r.id} type="button" role="radio" aria-checked={r.id === rhythmId} className={r.id === rhythmId ? "is-active" : ""} onClick={() => setRhythm(r.id)}>{tr(r.label)}</button>)}</div>
        <div className="th-segmented" role="radiogroup" aria-label={tr("Length")}>{[1, 3, 5].map((m) => <button key={m} type="button" role="radio" aria-checked={m === minutes} className={m === minutes ? "is-active" : ""} onClick={() => setMinutes(m)}>{tr("{0} min", [m])}</button>)}</div></>}
      <button type="button" className={`th-button ${running ? "th-button--outline" : "th-button--primary"}`} onClick={() => { if (running) setElapsed(null); else { started.current = Date.now(); setDone(false); setElapsed(0); } }}>{running ? tr("Stop") : done ? tr("Again") : tr("Start")}</button>
      <p className="th-fineprint">{tr("If you feel dizzy, stop and breathe normally. This exercise doesn't replace care from your therapist.")}</p>
    </ExerciseShell>
  );
}

const SENSES = [
  { n: 5, title: "Things you can see", hint: "Look around slowly. Notice colours, shapes and light." },
  { n: 4, title: "Things you can feel", hint: "Your feet on the floor, your clothes, the air on your skin." },
  { n: 3, title: "Things you can hear", hint: "Sounds near you, and sounds far away." },
  { n: 2, title: "Things you can smell", hint: "If you notice nothing, think of two smells you like." },
  { n: 1, title: "Thing you can taste", hint: "A sip of water, or the taste in your mouth now." },
];
export function GroundingPage({ user }: { user: SessionUser }) {
  const [step, setStep] = useState(0); const [count, setCount] = useState(0);
  const s = SENSES[step];
  const go = (n: number) => { setStep(n); setCount(0); };
  return (
    <ExerciseShell user={user} title={tr("5-4-3-2-1 grounding")} intro={tr("Name each thing quietly, or say it out loud. Take your time.")}>
      <div className="cl-steps" role="progressbar" aria-label={tr("Steps")} aria-valuemin={0} aria-valuemax={5} aria-valuenow={step}>{SENSES.map((x, i) => <i key={x.n} className={i < step ? "is-done" : ""} />)}</div>
      {s ? (
        <section className="th-panel th-panel--auto cl-sense" aria-live="polite">
          <span className="cl-sense-number">{s.n}</span><h2>{tr(s.title)}</h2><p className="th-muted">{tr(s.hint)}</p>
          <div className="cl-taps">{Array.from({ length: s.n }, (_, i) => <button key={i} type="button" aria-pressed={i < count} className={i < count ? "is-on" : ""} aria-label={tr("{0} of {1}", [i + 1, s.n])} onClick={() => setCount(i < count ? i : i + 1)}>{i < count ? "✓" : ""}</button>)}</div>
          <button type="button" className="th-button th-button--primary" onClick={() => go(step + 1)}>{step === 4 ? tr("Finish") : tr("Next")}</button>
          {step > 0 && <button type="button" className="th-text-button" onClick={() => go(step - 1)}>{tr("Back")}</button>}
        </section>
      ) : (
        <section className="th-panel th-panel--auto cl-sense"><h2>{tr("Well done")}</h2><p className="th-muted">{tr("Notice how your body feels now. You can do this again whenever you need it.")}</p>
          <button type="button" className="th-button th-button--light" onClick={() => go(0)}>{tr("Again")}</button><Link className="th-text-button" href="/patient/homework">{tr("Back to practice")}</Link></section>
      )}
    </ExerciseShell>
  );
}
