import { useEffect, useState } from "react";
import type { FormEvent } from "react";
import { Link, navigate, usePath } from "../lib/router";
import { api, errorMessage, formatDate, formatDateTime, useApi } from "../lib/api";
import type { FeedbackPace, SessionUser, TherapySession } from "../lib/api";
import { useAuth } from "../lib/auth";
import { ChangePasswordForm, Chip, ConfirmDialog, Empty, ErrorState, Heading, Loading, Notice, NotificationsPage, RequireRole, SessionStatusBadge, Shell, refreshUnread, useSignOut } from "../components/AppShell";
import { BellIcon, CheckIcon, CloseIcon, GlobeIcon, HelpIcon, ShieldIcon, PatientsIcon, PersonIcon, SignOutIcon } from "../components/TherapistIcons";
import { LanguageChoice } from "../components/LanguageToggle";
import { WithdrawConsent } from "../components/Safety";
import { PatientData } from "../components/DataRights";
import { CrisisHelp } from "../components/Review";
import { SettingsRow } from "./Therapist";
import { BreathingPage, GroundingPage, HomeworkList, HomeworkPage, PracticePage, isOpen } from "./PatientPractice";
import { FEEDBACK_PACE, REASSURANCE } from "../lib/clinical";
import type { ExposurePreferences, Homework } from "../lib/clinical";
import { fromTo, tr } from "../lib/i18n";

type TherapistLink = { linkId: string; status: "PENDING" | "ACTIVE"; requestedAt: string; respondedAt: string | null; therapist: { id: string; name: string; professionalTitle: string | null; specialization: string | null; clinicAddress: string | null; verified: boolean } };
type PatientDashboard = {
  patientCode: string | null; pendingRequests: number; activeTherapists: number; upcoming: TherapySession[]; recent: TherapySession[]; homework: Homework[];
  progress: { completedSessions: number; sharedSummaries: number; latestAnxietyChange: number | null; trend: { date: string; before: number; after: number }[] };
};

function CopyCode({ code }: { code: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <button type="button" className="th-chip" onClick={() => navigator.clipboard?.writeText(code).then(() => { setCopied(true); setTimeout(() => setCopied(false), 2000); }).catch(() => {})}>
      {copied ? tr("Copied") : tr("Copy code")}
    </button>
  );
}

function SessionList({ sessions }: { sessions: TherapySession[] }) {
  return (
    <ul className="th-rows">
      {sessions.map((s) => (
        <li key={s.id}><Link className="th-row th-row--link" href={`/patient/sessions/${s.id}`}>
          <div><strong>{formatDateTime(s.scheduledAt)}</strong><span>{tr("With {0}{1}", [s.therapist.name, s.scene ? ` · ${tr(s.scene.name)}` : ""])} · {tr("{0} min", [s.plannedMinutes])}</span></div>
          <SessionStatusBadge status={s.status} />
        </Link></li>
      ))}
    </ul>
  );
}

/* ---------------------------------------------------------------- dashboard */

function Dashboard({ user }: { user: SessionUser }) {
  const { data, error, loading, reload } = useApi<PatientDashboard>("/dashboard");
  const change = data?.progress.latestAnxietyChange;
  return (
    <Shell user={user} tab="home">
      <div className="th-wide">
        <Heading kicker={tr("YOUR DASHBOARD")} title={tr("Welcome, {0}", [user.firstName])}>{tr("Your sessions are planned and guided by your therapist. MindScene doesn't diagnose or treat on its own.")}</Heading>
        <CrisisHelp />
        {loading && <Loading />}
        {error && <ErrorState error={error} onRetry={reload} />}
        {data && (
          <>
            {data.pendingRequests > 0 && (
              <div className="th-banner th-banner--info" role="status"><BellIcon /><p><strong>{tr("{0} asked to access your data.", [data.pendingRequests === 1 ? tr("A therapist") : tr("{0} therapists", [data.pendingRequests])])}</strong> <Link href="/patient/therapists">{tr("Review the request")}</Link></p></div>
            )}
            <div className="th-columns">
              <div className="th-stack-col">
                <section className="th-panel th-panel--auto" aria-labelledby="upcoming-title">
                  <div className="th-panel-head"><h2 id="upcoming-title">{tr("Upcoming sessions")}</h2><Link className="th-chip" href="/patient/sessions">{tr("All sessions")}</Link></div>
                  {data.upcoming.length === 0 && <p className="th-empty">{tr("No upcoming sessions. Your therapist schedules sessions with you.")}</p>}
                  <SessionList sessions={data.upcoming} />
                </section>
                <section className="th-panel th-panel--auto" aria-labelledby="practice-title">
                  <div className="th-panel-head"><h2 id="practice-title">{tr("Practice between sessions")}</h2><Link className="th-chip" href="/patient/homework">{tr("All practice")}</Link></div>
                  {data.homework.filter(isOpen).length === 0 && <p className="th-empty">{tr("No open tasks. You can use the breathing and grounding exercises at any time.")}</p>}
                  <HomeworkList tasks={data.homework.filter(isOpen).slice(0, 3)} />
                </section>
                <section className="th-panel th-panel--auto" aria-labelledby="progress-title">
                  <h2 id="progress-title">{tr("Your progress")}</h2>
                  <dl className="th-stats th-stats--inline">
                    <div><dt>{tr("COMPLETED SESSIONS")}</dt><dd>{data.progress.completedSessions}</dd></div>
                    <div><dt>{tr("LATEST ANXIETY CHANGE")}</dt><dd>{change == null ? "—" : `${change > 0 ? "+" : ""}${change}`}</dd></div>
                  </dl>
                  {data.progress.trend.length > 0 ? (
                    <ul className="th-trend">{data.progress.trend.map((t, i) => (
                      <li key={i}><span>{formatDate(t.date)}</span><span className="th-trend-bar" aria-label={tr("Before {0}, after {1}", [t.before, t.after])}><i style={{ width: `${t.before * 10}%` }} className="is-before" /><i style={{ width: `${t.after * 10}%` }} className="is-after" /></span><strong>{fromTo(t.before, t.after)}</strong></li>
                    ))}</ul>
                  ) : <p className="th-muted">{tr("Your anxiety before and after each session (0–10) appears here when your therapist shares a session summary.")}</p>}
                </section>
              </div>
              <div className="th-stack-col">
                <section className="th-panel th-panel--auto" aria-labelledby="code-title">
                  <h2 id="code-title">{tr("Your Code:")}</h2>
                  <p className="th-code-large">{data.patientCode}</p>
                  <p className="th-muted">{tr("Give this code to your therapist so they can send you an access request. You decide whether to accept it.")}</p>
                  {data.patientCode && <CopyCode code={data.patientCode} />}
                </section>
                <section className="th-panel th-panel--auto" aria-labelledby="therapists-title">
                  <div className="th-panel-head"><h2 id="therapists-title">{tr("Your therapists")}</h2><Link className="th-chip" href="/patient/therapists">{tr("Manage")}</Link></div>
                  <p className="th-muted">{data.activeTherapists ? tr("Therapists with access to your MindScene data: {0}", [data.activeTherapists]) : tr("No therapist has access to your data yet.")}</p>
                </section>
                {data.recent.length > 0 && (
                  <section className="th-panel th-panel--auto" aria-labelledby="recent-title">
                    <h2 id="recent-title">{tr("Recent sessions")}</h2>
                    <SessionList sessions={data.recent} />
                  </section>
                )}
              </div>
            </div>
          </>
        )}
      </div>
    </Shell>
  );
}

/* ---------------------------------------------------------------- sessions */

function Sessions({ user, search }: { user: SessionUser; search: URLSearchParams }) {
  const view = (["upcoming", "past", "cancelled"] as const).find((v) => v === search.get("view")) ?? "upcoming";
  const { data, error, loading, reload } = useApi<{ sessions: TherapySession[] }>(`/sessions?scope=${view}`);
  return (
    <Shell user={user} tab="sessions">
      <div className="th-narrow th-narrow--wide">
        <Heading kicker={tr("SESSIONS")} title={tr("Your sessions")}>{tr("Sessions your therapist planned with you.")}</Heading>
        <div className="th-chip-row" role="group" aria-label={tr("Show sessions")}>
          <Chip active={view === "upcoming"} onClick={() => navigate("/patient/sessions")}>{tr("Upcoming")}</Chip>
          <Chip active={view === "past"} onClick={() => navigate("/patient/sessions?view=past")}>{tr("History")}</Chip>
          <Chip active={view === "cancelled"} onClick={() => navigate("/patient/sessions?view=cancelled")}>{tr("Cancelled")}</Chip>
        </div>
        {loading && <Loading />}
        {error && <ErrorState error={error} onRetry={reload} />}
        {data && data.sessions.length === 0 && <Empty>{view === "upcoming" ? tr("No upcoming sessions.") : view === "past" ? tr("No completed sessions yet.") : tr("No cancelled sessions.")}</Empty>}
        {data && data.sessions.length > 0 && <section className="th-panel th-panel--auto"><SessionList sessions={data.sessions} /></section>}
      </div>
    </Shell>
  );
}

function SessionDetail({ user, sessionId }: { user: SessionUser; sessionId: string }) {
  const { data, error, loading, reload, setData } = useApi<{ session: TherapySession }>(`/sessions/${sessionId}`);
  const [withdrawing, setWithdrawing] = useState(false);
  const [confirming, setConfirming] = useState(false); const [reason, setReason] = useState(""); const [busy, setBusy] = useState(false); const [actionError, setActionError] = useState("");
  const s = data?.session;
  async function cancel() {
    setBusy(true); setActionError("");
    try { setData(await api(`/sessions/${sessionId}/cancel`, { body: reason.trim() ? { reason: reason.trim() } : {} })); setConfirming(false); }
    catch (err) { setActionError(errorMessage(err)); setConfirming(false); } finally { setBusy(false); }
  }
  const summary = s?.summary;
  const change = summary && summary.anxietyBefore != null && summary.anxietyAfter != null ? summary.anxietyAfter - summary.anxietyBefore : null;
  return (
    <Shell user={user} tab="sessions" back="/patient/sessions">
      <div className="th-narrow th-narrow--wide">
        {loading && <Loading />}
        {error && <ErrorState error={error} onRetry={reload} />}
        {s && (
          <>
            <Heading kicker={s.status === "COMPLETED" ? tr("SESSION SUMMARY") : tr("APPOINTMENT DETAILS")} title={s.status === "COMPLETED" ? tr("Session complete") : formatDateTime(s.scheduledAt)} actions={<SessionStatusBadge status={s.status} />} />
            <dl className="th-card th-details">
              <div><dt>{tr("DATE AND TIME")}</dt><dd>{formatDateTime(s.scheduledAt)}</dd></div>
              <div><dt>{tr("THERAPIST")}</dt><dd>{s.therapist.name}{s.therapist.professionalTitle ? ` · ${s.therapist.professionalTitle}` : ""}</dd></div>
              <div><dt>{tr("EXPERIENCE")}</dt><dd>{s.scene ? `${tr(s.scene.name)} (VR)` : tr("To be decided by your therapist")}</dd></div>
              <div><dt>{tr("PLANNED LENGTH")}</dt><dd>{tr("{0} min", [s.plannedMinutes])}</dd></div>
              {s.status === "CANCELLED" && <div><dt>{tr("CANCELLED")}</dt><dd>{s.endReason ? s.endReason === "ACCESS_ENDED" ? tr("Your therapist is no longer available") : tr(s.endReason === "KILL_SWITCH" ? "Stopped for your safety" : "You withdrew your consent") : s.cancelReason ?? tr("Cancelled")}</dd></div>}
            </dl>
            <CrisisHelp watch={s.status} />
            {s.status === "IN_PROGRESS" && (
              <section className="th-card">
                <h2 className="th-section-label">{tr("YOUR SESSION IS RUNNING")}</h2>
                <p>{tr("In the headset, hold the menu button for one second to stop. To end the whole session and take back your consent, use the button below. You never have to give a reason.")}</p>
                <button type="button" className="th-button th-button--danger" onClick={() => setWithdrawing(true)}>{tr("Withdraw consent and stop")}</button>
              </section>
            )}
            {s.status === "COMPLETED" && s.endReason === "CONSENT_WITHDRAWN" && <Notice kind="info">{tr("You withdrew your consent, so this session ended early.")}</Notice>}
            {s.status === "COMPLETED" && s.endReason === "ACCESS_ENDED" && <Notice kind="info">{tr("This session ended early because your therapist is no longer available to you on MindScene.")}</Notice>}
            {s.status === "COMPLETED" && (summary ? (
              <section className="th-card">
                <h2 className="th-section-label">{tr("HOW IT WENT")}</h2>
                <dl className="th-stats th-stats--inline">
                  <div><dt>{tr("DURATION")}</dt><dd>{summary.durationMinutes != null ? tr("{0} min", [summary.durationMinutes]) : "—"}</dd></div>
                  <div><dt>{tr("ANXIETY BEFORE")}</dt><dd>{summary.anxietyBefore ?? "—"}<small>/10</small></dd></div>
                  <div><dt>{tr("ANXIETY AFTER")}</dt><dd>{summary.anxietyAfter ?? "—"}<small>/10</small></dd></div>
                </dl>
                {change != null && <p className="th-muted">{change < 0 ? tr("Your anxiety went down by {0} during this session.", [-change]) : change === 0 ? tr("Your anxiety stayed the same.") : tr("Your anxiety went up by {0}. Your therapist will talk with you about it.", [change])}</p>}
              </section>
            ) : <Notice kind="info">{tr("Your therapist hasn't shared a summary of this session.")}</Notice>)}
            {s.status === "COMPLETED" && <FeedbackForm session={s} onSaved={setData} />}
            {s.status === "SCHEDULED" && (
              <>
                <p className="th-fineprint">{tr("To reschedule, contact your therapist. During a VR session you can stop at any time.")}</p>
                <Notice kind="error">{actionError}</Notice>
                <button type="button" className="th-button th-button--outline" onClick={() => setConfirming(true)}>{tr("Cancel session")}</button>
              </>
            )}
            <Link className="th-button th-button--light" href="/patient">{tr("Back to dashboard")}{" "}<span className="arrow" aria-hidden="true">→</span></Link>
          </>
        )}
      </div>
      {withdrawing && s && <WithdrawConsent sessionId={s.id} by="PATIENT" onCancel={() => setWithdrawing(false)} onDone={(r) => { setWithdrawing(false); if (r.session) setData({ session: r.session }); else void reload(); }} />}
      {confirming && (
        <ConfirmDialog title={tr("Cancel this session?")} confirmLabel={tr("Yes, cancel")} busy={busy} onCancel={() => setConfirming(false)} onConfirm={cancel}>
          <p>{tr("Your therapist will be notified.")}</p>
          <label className="th-field"><span>{tr("Reason (optional)")}</span><input value={reason} maxLength={300} onChange={(e) => setReason(e.target.value)} /></label>
        </ConfirmDialog>
      )}
    </Shell>
  );
}

/** How the pace felt. It helps the therapist plan the next step; it never changes a session on its own. */
function FeedbackForm({ session, onSaved }: { session: TherapySession; onSaved: (r: { session: TherapySession }) => void }) {
  const [pace, setPace] = useState<FeedbackPace | null>(session.feedback?.pace ?? null); const [note, setNote] = useState(session.feedback?.note ?? "");
  const [busy, setBusy] = useState(false); const [message, setMessage] = useState<{ kind: "error" | "success"; text: string } | null>(null);
  async function submit(event: FormEvent) {
    event.preventDefault(); if (!pace) return;
    setBusy(true); setMessage(null);
    try { onSaved(await api(`/sessions/${session.id}/feedback`, { body: { pace, note: note.trim() || null } })); setMessage({ kind: "success", text: tr("Thank you. Your therapist can see your feedback.") }); }
    catch (err) { setMessage({ kind: "error", text: errorMessage(err) }); } finally { setBusy(false); }
  }
  return (
    <form className="th-panel th-panel--auto" onSubmit={submit} aria-labelledby="feedback-title">
      <h2 id="feedback-title">{tr("How was the pace?")}</h2>
      <div className="cl-choices" role="radiogroup" aria-labelledby="feedback-title">{FEEDBACK_PACE.map((f) => <button key={f.value} type="button" role="radio" aria-checked={pace === f.value} className={pace === f.value ? "is-active" : ""} onClick={() => setPace(f.value)}>{tr(f.label)}</button>)}</div>
      <label className="th-field"><span>{tr("Anything your therapist should know? (optional)")}</span><textarea className="th-textarea" dir="auto" rows={3} maxLength={1000} value={note} onChange={(e) => setNote(e.target.value)} /></label>
      {message && <Notice kind={message.kind}>{message.text}</Notice>}
      <button className="th-button th-button--light" disabled={busy || !pace}>{busy ? tr("Saving…") : session.feedback ? tr("Update feedback") : tr("Send feedback")}</button>
    </form>
  );
}

/* ---------------------------------------------------------------- therapists & access */

function Therapists({ user }: { user: SessionUser }) {
  const { data, error, loading, reload } = useApi<{ therapists: TherapistLink[] }>("/patient/therapists");
  const [result, setResult] = useState<{ accepted: boolean; name: string } | null>(null);
  const [removing, setRemoving] = useState<TherapistLink | null>(null);
  const [busy, setBusy] = useState(""); const [actionError, setActionError] = useState("");
  const pending = data?.therapists.filter((t) => t.status === "PENDING") ?? [];
  const active = data?.therapists.filter((t) => t.status === "ACTIVE") ?? [];
  async function respond(link: TherapistLink, accept: boolean) {
    setBusy(link.linkId); setActionError("");
    try { await api(`/patient/requests/${link.linkId}/respond`, { body: { accept } }); setResult({ accepted: accept, name: link.therapist.name }); refreshUnread(); await reload(); }
    catch (err) { setActionError(errorMessage(err)); } finally { setBusy(""); }
  }
  async function remove() {
    if (!removing) return;
    setBusy("remove");
    try { await api(`/patient/therapists/${removing.linkId}`, { method: "DELETE" }); setRemoving(null); await reload(); }
    catch (err) { setActionError(errorMessage(err)); setRemoving(null); } finally { setBusy(""); }
  }
  if (result) {
    return (
      <Shell user={user} tab="therapists">
        <div className="th-result">
          <span className={`th-result-badge${result.accepted ? "" : " is-denied"}`}>{result.accepted ? <CheckIcon /> : <CloseIcon />}</span>
          <span className="th-kicker">{tr("YOUR PRIVACY")}</span>
          <h1>{result.accepted ? tr("Request accepted") : tr("Request denied")}</h1>
          <p>{result.accepted ? tr("You accepted Dr. {0}'s request. They can now see your sessions with them and plan new ones.", [result.name]) : tr("Dr. {0} won't get access to your data.", [result.name])}</p>
          <button type="button" className="th-button th-button--light" onClick={() => setResult(null)}>{tr("Back to therapists")}</button>
        </div>
      </Shell>
    );
  }
  return (
    <Shell user={user} tab="therapists">
      <div className="th-narrow th-narrow--wide">
        <Heading kicker={tr("YOUR PRIVACY")} title={tr("Your therapists")}>{tr("You choose which therapists can see your MindScene data. You can remove access at any time.")}</Heading>
        {loading && <Loading />}
        {error && <ErrorState error={error} onRetry={reload} />}
        <Notice kind="error">{actionError}</Notice>
        {pending.map((link) => (
          <section key={link.linkId} className="th-card th-request-card" aria-label={tr("Access request from {0}", [link.therapist.name])}>
            <span className="th-kicker">{tr("ACCESS REQUEST")}</span>
            <h2>{tr("Dr. {0}", [link.therapist.name])}</h2>
            <p className="th-muted">{[link.therapist.professionalTitle, link.therapist.specialization].filter(Boolean).join(" · ")}{link.therapist.verified ? " " + tr("· Verified therapist") : ""}</p>
            <p>{tr("This therapist wants to access your data: your name, your sessions with them, and your profile details if you choose to share them.")}</p>
            <div className="th-actions">
              <button type="button" className="th-button th-button--primary th-button--small" disabled={busy === link.linkId} onClick={() => respond(link, true)}>{tr("Accept")}</button>
              <button type="button" className="th-button th-button--outline th-button--small" disabled={busy === link.linkId} onClick={() => respond(link, false)}>{tr("Deny")}</button>
            </div>
          </section>
        ))}
        {data && active.length === 0 && pending.length === 0 && <Empty>{tr("No therapists yet. Share your code with your therapist so they can send you a request.")}</Empty>}
        {active.length > 0 && <h2 className="th-section-label">{tr("WITH ACCESS")}</h2>}
        <ul className="th-stack">
          {active.map((link) => (
            <li key={link.linkId} className="th-card">
              <div className="th-appointment-head"><h2>{tr("Dr. {0}", [link.therapist.name])}</h2>{link.therapist.verified && <span className="th-tag is-ok">{tr("Verified")}</span>}</div>
              <p className="th-muted">{[link.therapist.professionalTitle, link.therapist.specialization].filter(Boolean).join(" · ") || tr("Therapist")}</p>
              {link.therapist.clinicAddress && <p className="th-muted">{link.therapist.clinicAddress}</p>}
              <p className="th-fineprint">{tr("Access since {0}", [link.respondedAt ? formatDate(link.respondedAt) : "—"])}</p>
              <button type="button" className="th-text-button th-danger-link" onClick={() => setRemoving(link)}>{tr("Remove access")}</button>
            </li>
          ))}
        </ul>
      </div>
      {removing && (
        <ConfirmDialog title={tr("Remove this therapist's access?")} confirmLabel={tr("Remove access")} busy={busy === "remove"} onCancel={() => setRemoving(null)} onConfirm={remove}>{tr("Dr. {0} will no longer see your data, and your upcoming sessions with them will be cancelled.", [removing.therapist.name])}</ConfirmDialog>
      )}
    </Shell>
  );
}

/* ---------------------------------------------------------------- profile & settings */

type PatientProfile = { user: { email: string; firstName: string; lastName: string; phone: string | null }; patient: { patientCode: string; gender: string | null; dateOfBirth: string | null; supportPreferences: string[]; shareDataWithTherapist: boolean; exposurePreferences: ExposurePreferences | null } };
const NO_PREFERENCES: ExposurePreferences = { pace: "STANDARD", calmWater: false, reassurance: [] };

function Profile({ user }: { user: SessionUser }) {
  const { refresh } = useAuth();
  const { data, error, loading, reload } = useApi<PatientProfile>("/profile");
  const [form, setForm] = useState({ firstName: "", lastName: "", phone: "", gender: "", dateOfBirth: "", supportPreferences: [] as string[], shareDataWithTherapist: false, exposure: NO_PREFERENCES });
  const [busy, setBusy] = useState(false); const [message, setMessage] = useState<{ kind: "error" | "success"; text: string } | null>(null);
  useEffect(() => {
    if (data) setForm({ firstName: data.user.firstName, lastName: data.user.lastName, phone: data.user.phone ?? "", gender: data.patient.gender ?? "", dateOfBirth: data.patient.dateOfBirth ?? "", supportPreferences: data.patient.supportPreferences, shareDataWithTherapist: data.patient.shareDataWithTherapist, exposure: data.patient.exposurePreferences ?? NO_PREFERENCES });
  }, [data]);
  const set = (patch: Partial<typeof form>) => { setForm({ ...form, ...patch }); setMessage(null); };
  async function submit(event: FormEvent) {
    event.preventDefault(); setBusy(true); setMessage(null);
    try {
      await api("/profile", { method: "PATCH", body: { firstName: form.firstName.trim(), lastName: form.lastName.trim(), phone: form.phone.trim() || null, gender: form.gender || null, ...(form.dateOfBirth && form.dateOfBirth !== data?.patient.dateOfBirth ? { dateOfBirth: form.dateOfBirth } : {}), supportPreferences: form.supportPreferences, shareDataWithTherapist: form.shareDataWithTherapist, exposurePreferences: form.exposure } });
      await refresh(); await reload(); setMessage({ kind: "success", text: tr("Your profile was saved.") });
    } catch (err) { setMessage({ kind: "error", text: errorMessage(err) }); } finally { setBusy(false); }
  }
  return (
    <Shell user={user} tab="settings" back="/patient/settings">
      {loading && <Loading />}
      {error && <ErrorState error={error} onRetry={reload} />}
      {data && (
        <form className="th-form th-form--wide" onSubmit={submit} noValidate>
          <Heading kicker={tr("PERSONAL INFORMATION")} title={tr("Your profile")} />
          <div className="th-form-grid">
            <label className="th-field"><span>{tr("First name")}</span><input value={form.firstName} autoComplete="given-name" onChange={(e) => set({ firstName: e.target.value })} /></label>
            <label className="th-field"><span>{tr("Last name")}</span><input value={form.lastName} autoComplete="family-name" onChange={(e) => set({ lastName: e.target.value })} /></label>
          </div>
          <label className="th-field"><span>{tr("Email")}</span><input value={data.user.email} readOnly /></label>
          <label className="th-field"><span>{tr("Phone")}</span><input type="tel" value={form.phone} autoComplete="tel" placeholder="+20 100 000 0000" onChange={(e) => set({ phone: e.target.value })} /></label>
          <div className="th-form-grid">
            <label className="th-field"><span>{tr("Gender")}</span><select className="th-select" value={form.gender} onChange={(e) => set({ gender: e.target.value })}><option value="">{tr("Not specified")}</option><option value="Male">{tr("Male")}</option><option value="Female">{tr("Female")}</option></select></label>
            <label className="th-field"><span>{tr("Date of birth")}</span><input type="date" value={form.dateOfBirth} max={new Date().toISOString().slice(0, 10)} onChange={(e) => set({ dateOfBirth: e.target.value })} /></label>
          </div>
          <fieldset className="th-fieldset"><legend>{tr("What brings you to MindScene?")}</legend>
            {["Phobias", "Anxiety", "Other"].map((v) => (
              <label key={v} className="th-check-row th-check-row--compact"><input type="checkbox" checked={form.supportPreferences.includes(v)} onChange={(e) => set({ supportPreferences: e.target.checked ? [...form.supportPreferences, v] : form.supportPreferences.filter((x) => x !== v) })} /><span><strong>{tr(v)}</strong></span></label>
            ))}
          </fieldset>
          <fieldset className="th-fieldset"><legend>{tr("What helps you in a VR session?")}</legend>
            <p className="th-fineprint">{tr("Your therapists see these and take them into account. They decide the plan with you.")}</p>
            <label className="th-check-row th-check-row--compact"><input type="checkbox" checked={form.exposure.pace === "GENTLE"} onChange={(e) => set({ exposure: { ...form.exposure, pace: e.target.checked ? "GENTLE" : "STANDARD" } })} /><span><strong>{tr("I prefer to go slowly")}</strong></span></label>
            <label className="th-check-row th-check-row--compact"><input type="checkbox" checked={form.exposure.calmWater} onChange={(e) => set({ exposure: { ...form.exposure, calmWater: e.target.checked } })} /><span><strong>{tr("I prefer calm water at first")}</strong></span></label>
            {REASSURANCE.map((r) => <label key={r.key} className="th-check-row th-check-row--compact"><input type="checkbox" checked={form.exposure.reassurance.includes(r.key)} onChange={(e) => set({ exposure: { ...form.exposure, reassurance: e.target.checked ? [...form.exposure.reassurance, r.key] : form.exposure.reassurance.filter((x) => x !== r.key) } })} /><span><strong>{tr(r.label)}</strong></span></label>)}
          </fieldset>
          <h2 className="th-section-label">{tr("PRIVACY")}</h2>
          <label className="th-check-row"><input type="checkbox" checked={form.shareDataWithTherapist} onChange={(e) => set({ shareDataWithTherapist: e.target.checked })} />
            <span><strong>{tr("Share my profile details with my therapists")}</strong><small>{tr("Gender, date of birth and what brings you here. Therapists always see your name once you accept their request.")}</small></span></label>
          {message && <Notice kind={message.kind}>{message.text}</Notice>}
          <button className="th-button th-button--light" disabled={busy}>{busy ? tr("Saving…") : tr("Save changes")}</button>
        </form>
      )}
    </Shell>
  );
}

function Settings({ user }: { user: SessionUser }) {
  const signOut = useSignOut();
  return (
    <Shell user={user} tab="settings">
      <div className="th-wide th-settings">
        <Heading kicker={tr("YOUR MINDSCENE")} title={tr("Settings")}>{tr("Manage your account and app preferences.")}</Heading>
        <div className="th-settings-grid">
          <div>
            <section><h2 className="th-section-label">{tr("ACCOUNT")}</h2><ul className="th-settings-list">
              <SettingsRow icon={<PersonIcon />} label={tr("Personal information")} href="/patient/profile" />
              <SettingsRow icon={<PatientsIcon />} label={tr("Who can see your data")} href="/patient/therapists" />
              <SettingsRow icon={<ShieldIcon />} label={tr("Your data: copy, correct or delete")} href="/patient/data" />
            </ul></section>
            <section><h2 className="th-section-label">{tr("PREFERENCES")}</h2><ul className="th-settings-list">
              <SettingsRow icon={<BellIcon />} label={tr("Notifications")} href="/patient/notifications" />
              <li><div className="th-settings-row cl-language"><span className="th-settings-icon"><GlobeIcon /></span><span className="th-settings-label">{tr("Language")}</span><LanguageChoice /></div></li>
            </ul></section>
          </div>
          <div>
            <section><h2 className="th-section-label">{tr("SUPPORT")}</h2><ul className="th-settings-list">
              <SettingsRow icon={<HelpIcon />} label={tr("Help and support")} href="/support" />
              <SettingsRow icon={<ShieldIcon />} label={tr("Privacy Policy")} href="/privacy" />
              <SettingsRow icon={<ShieldIcon />} label={tr("Terms of Use")} href="/terms" />
              <SettingsRow icon={<SignOutIcon />} label={signOut.busy ? tr("Signing out…") : tr("Sign out")} onClick={signOut.run} danger />
            </ul></section>
            <ChangePasswordForm />
          </div>
        </div>
      </div>
    </Shell>
  );
}

export default function Patient() {
  const location = usePath();
  const [path = "", query = ""] = location.split("?");
  const search = new URLSearchParams(query);
  const route = path.replace(/\/+$/, "");
  useEffect(() => { window.scrollTo(0, 0); }, [route]);
  return (
    <RequireRole role="PATIENT">
      {(user) => {
        if (route === "/patient") return <Dashboard user={user} />;
        if (route === "/patient/sessions") return <Sessions user={user} search={search} />;
        if (route === "/patient/therapists") return <Therapists user={user} />;
        if (route === "/patient/profile") return <Profile user={user} />;
        if (route === "/patient/data") return <PatientData user={user} />;
        if (route === "/patient/settings") return <Settings user={user} />;
        if (route === "/patient/notifications") return <NotificationsPage user={user} />;
        if (route === "/patient/homework") return <PracticePage user={user} />;
        if (route === "/patient/exercises/breathing") return <BreathingPage user={user} />;
        if (route === "/patient/exercises/grounding") return <GroundingPage user={user} />;
        const task = route.match(/^\/patient\/homework\/([\w-]{36})$/);
        if (task) return <HomeworkPage key={task[1]} user={user} id={task[1]!} />;
        const m = route.match(/^\/patient\/sessions\/([\w-]{36})$/);
        if (m) return <SessionDetail key={m[1]} user={user} sessionId={m[1]!} />;
        return <Shell user={user}><div className="th-result"><h1>{tr("Page not found")}</h1><p>{tr("This page doesn't exist.")}</p><Link className="th-button th-button--light" href="/patient">{tr("Back to dashboard")}</Link></div></Shell>;
      }}
    </RequireRole>
  );
}
