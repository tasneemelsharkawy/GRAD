import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { ChangeEvent, FormEvent, ReactNode } from "react";
import { Link, navigate, usePath } from "../lib/router";
import { API_BASE, ApiError, api, errorMessage, formatDate, formatDateTime, formatTime, timeAgo, useApi } from "../lib/api";
import type { Scene, SceneConfig, SessionUser, TherapySession, VrStatus } from "../lib/api";
import { useAuth } from "../lib/auth";
import {
  ChangePasswordForm, Chip, ConfirmDialog, Empty, ErrorState, Heading, Loading, Notice, NotificationsPage, RequireRole,
  SessionStatusBadge, Shell, VrBadge, useSignOut,
} from "../components/AppShell";
import { EirenePanel } from "../components/Eirene";
import { STAGE_NAMES_BY_SCENE, SceneArt, SceneConfigEditor, defaultsOf, exposureLevel, formatValue } from "../components/Scenes";
import { GateCriteria, OverrideCancelled, ReportPanel, useStageGate } from "../components/Clinical";
import { FearProfileCard, SceneSuggestions } from "../components/SceneSuggestions";
import { EmergencyStop, RevokeHeadset, StopNotice, TwoStepForm, WithdrawConsent } from "../components/Safety";
import type { Stopped } from "../components/Safety";
import { SafetyFlags, SessionReplay } from "../components/Review";
import { licenseState } from "../components/TherapistAccount";
import { LanguageChoice } from "../components/LanguageToggle";
import { FEEDBACK_PACE, OBSERVATIONS, REASSURANCE } from "../lib/clinical";
import type { ExposurePreferences, Gate, Recommendation } from "../lib/clinical";
import { ApprovalsPage, PatientProgressPanel, ProgressPage } from "./TherapistProgress";
import type { PatientProgressRow } from "./TherapistProgress";
import { BellIcon, CheckIcon, ChevronRightIcon, ClockIcon, CloseIcon, GlobeIcon, HelpIcon, PersonIcon, SearchIcon, ShieldIcon, SignOutIcon, VrIcon } from "../components/TherapistIcons";
import { formatSeconds, fromTo, locale, tr, trServer } from "../lib/i18n";

type Verification = "INCOMPLETE" | "PENDING_REVIEW" | "APPROVED" | "REJECTED";
type PatientRow = { linkId: string; status: "PENDING" | "ACTIVE"; requestedAt: string; patientId: string | null; patientCode: string | null; name: string | null; nextSession: { scheduledAt: string; sceneName: string | null } | null; lastSessionAt: string | null; completedSessions: number };

const greeting = () => { const h = new Date().getHours(); return h < 12 ? tr("Good morning") : h < 18 ? tr("Good afternoon") : tr("Good evening"); };
const patientLabel = (p: { name: string | null; patientCode: string | null }) => p.name ?? tr("Patient #{0}", [p.patientCode ?? ""]);
const toLocalInput = (date: Date) => new Date(date.getTime() - date.getTimezoneOffset() * 60000).toISOString().slice(0, 16);

function VerificationBanner({ status }: { status: Verification }) {
  if (status === "APPROVED") return null;
  const text: Record<Exclude<Verification, "APPROVED">, ReactNode> = {
    INCOMPLETE: <><strong>{tr("Finish your verification.")}</strong>{" "}{tr("Add your professional details and documents, then submit them. You can add patients and schedule sessions once your profile is approved.")}</>,
    PENDING_REVIEW: <><strong>{tr("Your profile is waiting for verification.")}</strong>{" "}{tr("Our team is reviewing your documents. You can add patients and schedule sessions once it's approved.")}</>,
    REJECTED: <><strong>{tr("Your verification needs attention.")}</strong>{" "}{tr("Check the reviewer's note, update your details and submit again.")}</>,
  };
  return (
    <div className="th-banner" role="status">
      <ClockIcon />
      <p>{text[status]} <Link href="/therapist/verification">{tr("Open verification")}</Link></p>
    </div>
  );
}

/* ================================================================== workspace */

type Dashboard = { verificationStatus: Verification; stats: { sessionsToday: number; activePatients: number; pendingRequests: number; completedThisMonth: number }; today: TherapySession[]; upcoming: TherapySession[]; approvals: { recommendations: number; reports: number; commands: number; total: number }; patientProgress: PatientProgressRow[]; unfinished: TherapySession[] };

function AssistantCard() {
  const configured = useApi<{ configured: boolean }>("/assistant/status").data?.configured ?? false;
  return (
    <section className="th-panel th-panel--auto" aria-labelledby="ai-title">
      <div className="th-panel-head"><h2 id="ai-title">{tr("✦ AI scene assistant")}</h2><span className="th-tag">{configured ? tr("You approve every change") : tr("Coming soon")}</span></div>
      {configured ? <p className="th-muted">{tr("During a session, write an instruction like “Move the patient further away from the pool”. The assistant suggests scene changes, and nothing reaches the VR headset until you approve them.")}</p> : <>
        <p className="th-muted">{tr("The assistant will turn instructions like “Move the patient further away from the pool” into scene changes that you approve before they reach the VR headset.")}</p>
        <p className="th-muted">{tr("It isn't connected yet. Recommendations for the next session are calculated by fixed rules from the patient's results, and they always wait for your approval.")}</p>
      </>}
      <Link className="th-button th-button--primary" href="/therapist/sessions/new">{tr("Plan a VR session")}{" "}<span className="arrow" aria-hidden="true">→</span></Link>
    </section>
  );
}

function Workspace({ user }: { user: SessionUser }) {
  const dayStart = useMemo(() => { const d = new Date(); d.setHours(0, 0, 0, 0); return d.toISOString(); }, []);
  const { data, error, loading, reload } = useApi<Dashboard>(`/dashboard?dayStart=${encodeURIComponent(dayStart)}`);
  const date = new Date();
  const dateLabel = `${date.toLocaleDateString(locale(), { weekday: "long" })}, ${date.toLocaleDateString(locale(), { day: "numeric", month: "short" })}`;
  return (
    <Shell user={user} tab="home">
      <div className="th-wide">
        <Heading kicker={tr("YOUR WORKSPACE")} title={tr("{0}, Dr. {1}", [greeting(), user.firstName])}>{dateLabel} · {tr("Your practice at a glance")}</Heading>
        {data && <VerificationBanner status={data.verificationStatus} />}
        {loading && <Loading />}
        {error && <ErrorState error={error} onRetry={reload} />}
        {data && (
          <>
            <dl className="th-stats">
              <div><dt>{tr("SESSIONS TODAY")}</dt><dd>{data.stats.sessionsToday}</dd></div>
              <div><dt>{tr("ACTIVE PATIENTS")}</dt><dd>{data.stats.activePatients}</dd></div>
              <div><dt>{tr("ACCESS REQUESTS")}</dt><dd>{data.stats.pendingRequests ? tr("{0} waiting", [data.stats.pendingRequests]) : tr("None")}</dd></div>
              <div><dt>{tr("COMPLETED THIS MONTH")}</dt><dd>{data.stats.completedThisMonth}</dd></div>
            </dl>
            <SafetyFlags />
            {data.unfinished.length > 0 && (
              <div className="th-banner" role="status"><ClockIcon /><p><strong>{tr("Sessions that were never closed: {0}", [data.unfinished.length])}</strong> · {tr("Complete them to save their results.")}</p>
                <div className="th-chip-row">{data.unfinished.map((x) => <Link key={x.id} className="th-chip" href={`/therapist/sessions/${x.id}`}>{x.patient?.name} · {formatDate(x.scheduledAt)}</Link>)}</div></div>
            )}
            {data.approvals.total > 0 && (
              <div className="th-banner th-banner--info" role="status"><ShieldIcon /><p><strong>{tr("Waiting for your decision: {0}", [data.approvals.total])}</strong> · {[data.approvals.commands > 0 && tr("Live scene changes: {0}", [data.approvals.commands]), data.approvals.recommendations > 0 && tr("Recommendations: {0}", [data.approvals.recommendations]), data.approvals.reports > 0 && tr("Session reports: {0}", [data.approvals.reports])].filter(Boolean).join(" · ")} · <Link href="/therapist/approvals">{tr("Open approvals")}</Link></p></div>
            )}
            <div className="th-columns">
              <section className="th-panel" aria-labelledby="today-title">
                <div className="th-panel-head"><h2 id="today-title">{tr("Today’s appointments")}</h2><Link className="th-chip" href="/therapist/schedule">{tr("View schedule")}</Link></div>
                {data.today.length === 0 && <p className="th-empty">{tr("No sessions today.")}</p>}
                <SessionRows sessions={data.today} timeOnly />
                {data.upcoming.length > 0 && <><h3 className="th-subtitle">{tr("Coming up")}</h3><SessionRows sessions={data.upcoming} /></>}
                <h3 className="th-subtitle">{tr("Quick actions")}</h3>
                <div className="th-chip-row">
                  <Link className="th-chip" href="/therapist/sessions/new">{tr("New session")}</Link>
                  <Link className="th-chip" href="/therapist/scenes">{tr("Open VR Scene Library")}</Link>
                  <Link className="th-chip" href="/therapist/patients#add-patient">{tr("Add a patient")}</Link>
                  <Link className="th-chip" href="/therapist/profile">{tr("Edit profile")}</Link>
                </div>
              </section>
              <div className="th-stack-col">
              <PatientProgressPanel rows={data.patientProgress} />
              <AssistantCard />
              </div>
            </div>
          </>
        )}
      </div>
    </Shell>
  );
}

function SessionRows({ sessions, timeOnly }: { sessions: TherapySession[]; timeOnly?: boolean }) {
  return (
    <ul className="th-rows">
      {sessions.map((s) => (
        <li key={s.id}>
          <Link className="th-row th-row--link" href={`/therapist/sessions/${s.id}`}>
            <div>
              <strong>{timeOnly ? formatTime(s.scheduledAt) : formatDateTime(s.scheduledAt)} · {s.patient ? patientLabel(s.patient) : tr("Patient")}</strong>
              <span>{s.scene ? tr(s.scene.name) : tr("No scene selected")} · {tr("{0} min", [s.plannedMinutes])}</span>
            </div>
            {s.status === "SCHEDULED" ? <span className={`th-chip${s.scene ? " is-active" : ""}`}>{s.scene ? tr("Prepare VR") : tr("Open")}</span> : <SessionStatusBadge status={s.status} />}
          </Link>
        </li>
      ))}
    </ul>
  );
}

/* ================================================================== verification */

type TherapistProfileData = {
  user: { id: string; email: string; firstName: string; lastName: string; phone: string | null };
  therapist: {
    professionalTitle: string | null; specialization: string | null; licenseNumber: string | null; bio: string | null; gender: string | null;
    dateOfBirth: string | null; hasVrHeadset: boolean | null; clinicAddress: string | null; verificationStatus: Verification; submittedAt: string | null;
    licenseExpiresAt: string | null; licenseCheckedAt: string | null; licenseExpired: boolean; canRenewLicense: boolean; supervisorName: string | null; supervisorLicenseNumber: string | null;
    documents: { id: string; documentType: string; fileName: string; sizeBytes: number | null; reviewStatus: string; uploadedAt: string }[];
    latestReview: { decision: string; rejectionReason: string | null; reviewedAt: string } | null;
  };
};
const DOC_TYPES = [
  { value: "LICENSE", label: "Professional license" },
  { value: "DEGREE_CERTIFICATE", label: "Degree certificate" },
  { value: "PROFESSIONAL_CERTIFICATE", label: "Professional certificate" },
  { value: "NATIONAL_ID", label: "National ID" },
  { value: "OTHER", label: "Other" },
];

function VerificationPage({ user }: { user: SessionUser }) {
  const { refresh } = useAuth();
  const { data, error, loading, reload, setData } = useApi<TherapistProfileData>("/profile");
  const [docType, setDocType] = useState("LICENSE");
  const [busy, setBusy] = useState(""); const [message, setMessage] = useState<{ kind: "error" | "success"; text: string } | null>(null);
  const status = data?.therapist.verificationStatus;
  const editable = status === "INCOMPLETE" || status === "REJECTED";
  const renewing = !editable && Boolean(data?.therapist.canRenewLicense);

  async function upload(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0]; event.target.value = "";
    if (!file) return;
    setMessage(null);
    if (!["application/pdf", "image/png", "image/jpeg"].includes(file.type)) { setMessage({ kind: "error", text: tr("Upload a PDF, PNG or JPG file.") }); return; }
    if (file.size > 5 * 1024 * 1024) { setMessage({ kind: "error", text: tr("Files must be 5 MB or smaller.") }); return; }
    setBusy("upload");
    try {
      const dataUrl = await new Promise<string>((resolve, reject) => { const r = new FileReader(); r.onload = () => resolve(String(r.result)); r.onerror = () => reject(r.error); r.readAsDataURL(file); });
      await api("/therapist/documents", { body: { documentType: renewing ? "LICENSE" : docType, fileName: file.name, mimeType: file.type, data: dataUrl.split(",")[1] } });
      setMessage({ kind: "success", text: renewing ? tr("Uploaded. An administrator checks it and enters until when it is valid.") : tr("{0} uploaded.", [file.name]) }); await reload();
    } catch (err) { setMessage({ kind: "error", text: errorMessage(err) }); } finally { setBusy(""); }
  }
  async function remove(id: string) {
    setBusy(id);
    try { await api(`/therapist/documents/${id}`, { method: "DELETE" }); await reload(); } catch (err) { setMessage({ kind: "error", text: errorMessage(err) }); } finally { setBusy(""); }
  }
  async function submit() {
    setBusy("submit"); setMessage(null);
    try { setData(await api<TherapistProfileData>("/therapist/verification/submit", { method: "POST" })); await refresh(); setMessage({ kind: "success", text: tr("Submitted. We'll notify you when the review is done.") }); }
    catch (err) { setMessage({ kind: "error", text: errorMessage(err) }); } finally { setBusy(""); }
  }
  const t = data?.therapist;
  const checks = t ? [
    { ok: Boolean(t.professionalTitle), label: tr("Professional title") },
    { ok: Boolean(t.specialization), label: tr("Specialization") },
    { ok: Boolean(t.licenseNumber), label: tr("License number") },
    { ok: t.documents.some((d) => d.documentType === "LICENSE"), label: tr("License uploaded (a degree is not enough)") },
  ] : [];
  return (
    <Shell user={user} tab="settings" back="/therapist/settings">
      <div className="th-narrow th-narrow--wide">
        <Heading kicker={tr("ACCOUNT REVIEW")} title={tr("Verification")}>{tr("Patients can find and work with you once your account is verified.")}</Heading>
        {loading && <Loading />}
        {error && <ErrorState error={error} onRetry={reload} />}
        {t && (
          <>
            <div className={`th-verify-state is-${t.verificationStatus.toLowerCase()}`}>
              <strong>{{ INCOMPLETE: tr("Not submitted yet"), PENDING_REVIEW: tr("Waiting for review"), APPROVED: tr("Verified"), REJECTED: tr("Needs attention") }[t.verificationStatus]}</strong>
              <span>{t.verificationStatus === "PENDING_REVIEW" && t.submittedAt ? tr("Submitted {0}. Documents can't be changed during the review.", [formatDate(t.submittedAt)]) : t.verificationStatus === "APPROVED" ? (t.licenseExpired ? tr("Your license has expired. Until a new one is checked, you can't take on patients or plan and start sessions.") : tr("You can add patients and schedule sessions.")) : tr("Complete the checklist below and submit.")}</span>
              {t.verificationStatus === "REJECTED" && t.latestReview?.rejectionReason && <p className="th-review-note"><strong>{tr("Reviewer's note:")}</strong> {t.latestReview.rejectionReason}</p>}
            </div>
            {t.verificationStatus === "APPROVED" && <Notice kind={t.licenseExpired ? "error" : "info"}>{tr("License:")} {licenseState(t)}{renewing ? `. ${tr("Upload your current license below.")}` : ""}</Notice>}
            <section className="th-card">
              <h2 className="th-section-label">{tr("CHECKLIST")}</h2>
              <ul className="th-checklist">{checks.map((c) => <li key={c.label} className={c.ok ? "is-done" : ""}>{c.ok ? <CheckIcon /> : <span className="th-check-empty" />}{c.label}</li>)}</ul>
              {editable && <Link className="th-text-button" href="/therapist/profile">{tr("Edit professional details")}</Link>}
            </section>
            <section className="th-card">
              <h2 className="th-section-label">{tr("DOCUMENTS")}</h2>
              {t.documents.length === 0 && <p className="th-muted">{tr("No documents uploaded yet.")}</p>}
              <ul className="th-doc-list">
                {t.documents.map((d) => (
                  <li key={d.id}>
                    <div><strong>{tr(DOC_TYPES.find((x) => x.value === d.documentType)?.label ?? "Other")}</strong><span>{d.fileName}{d.sizeBytes ? tr(" · {0} KB", [Math.ceil(d.sizeBytes / 1024)]) : ""} · {formatDate(d.uploadedAt)}</span></div>
                    <a className="th-chip" href={`${API_BASE}/api/therapist/documents/${d.id}/file`} target="_blank" rel="noreferrer">{tr("View")}</a>
                    {editable && <button type="button" className="th-chip is-muted" disabled={busy === d.id} onClick={() => remove(d.id)}>{tr("Remove")}</button>}
                  </li>
                ))}
              </ul>
              {(editable || renewing) && (
                <div className="th-upload-row">
                  {editable && <label className="th-field"><span>{tr("Document type")}</span>
                    <select className="th-select" value={docType} onChange={(e) => setDocType(e.target.value)}>{DOC_TYPES.map((d) => <option key={d.value} value={d.value}>{tr(d.label)}</option>)}</select>
                  </label>}
                  <label className={`th-button th-button--light th-file-button${busy === "upload" ? " is-busy" : ""}`}>
                    {busy === "upload" ? tr("Uploading…") : tr("Upload file")}
                    <input className="th-sr" type="file" accept="application/pdf,image/png,image/jpeg" onChange={upload} disabled={busy === "upload"} />
                  </label>
                  <p className="th-fineprint">{tr("PDF, PNG or JPG, up to 5 MB. Files are only visible to you and MindScene reviewers.")}</p>
                </div>
              )}
            </section>
            {message && <Notice kind={message.kind}>{message.text}</Notice>}
            {editable && <button type="button" className="th-button th-button--primary" disabled={busy === "submit" || checks.some((c) => !c.ok)} onClick={submit}>{busy === "submit" ? tr("Submitting…") : tr("Submit for review")}</button>}
          </>
        )}
      </div>
    </Shell>
  );
}

/* ================================================================== schedule */

function Schedule({ user, search }: { user: SessionUser; search: URLSearchParams }) {
  const view = (["upcoming", "past", "cancelled"] as const).find((v) => v === search.get("view")) ?? "upcoming";
  const { data, error, loading, reload } = useApi<{ sessions: TherapySession[] }>(`/sessions?scope=${view}`);
  return (
    <Shell user={user} tab="sessions">
      <div className="th-narrow th-narrow--wide">
        <Heading kicker={tr("YOUR SCHEDULE")} title={tr("Sessions")} actions={<Link className="th-button th-button--primary th-button--small" href="/therapist/sessions/new">{tr("New session")}</Link>}>{tr("Sessions you planned with your patients.")}</Heading>
        <div className="th-chip-row" role="group" aria-label={tr("Show sessions")}>
          <Chip active={view === "upcoming"} onClick={() => navigate("/therapist/schedule")}>{tr("Upcoming")}</Chip>
          <Chip active={view === "past"} onClick={() => navigate("/therapist/schedule?view=past")}>{tr("Completed")}</Chip>
          <Chip active={view === "cancelled"} onClick={() => navigate("/therapist/schedule?view=cancelled")}>{tr("Cancelled")}</Chip>
        </div>
        {loading && <Loading />}
        {error && <ErrorState error={error} onRetry={reload} />}
        {data && data.sessions.length === 0 && <Empty>{view === "upcoming" ? tr("No upcoming sessions. Create one from a patient's page or with New session.") : view === "past" ? tr("No completed sessions yet.") : tr("No cancelled sessions.")}</Empty>}
        <ul className="th-stack">
          {data?.sessions.map((s) => (
            <li key={s.id}>
              <Link className={`th-card th-appointment is-${s.status.toLowerCase()}`} href={`/therapist/sessions/${s.id}`}>
                <div className="th-appointment-head"><h2>{formatDateTime(s.scheduledAt)}</h2><SessionStatusBadge status={s.status} /></div>
                <p className="th-appointment-patient">{s.patient ? patientLabel(s.patient) : ""}</p>
                <p className="th-appointment-meta">{s.status === "CANCELLED" ? s.cancelReason : tr("{0} · {1} min", [(s.scene && tr(s.scene.name)) ?? tr("No scene selected"), s.plannedMinutes])}</p>
              </Link>
            </li>
          ))}
        </ul>
      </div>
    </Shell>
  );
}

/* ================================================================== profile & settings */

function EditProfile({ user }: { user: SessionUser }) {
  const { refresh } = useAuth();
  const { data, error, loading, reload } = useApi<TherapistProfileData>("/profile");
  const [form, setForm] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false); const [message, setMessage] = useState<{ kind: "error" | "success"; text: string } | null>(null);
  useEffect(() => {
    if (!data) return;
    const t = data.therapist;
    setForm({ firstName: data.user.firstName, lastName: data.user.lastName, phone: data.user.phone ?? "", professionalTitle: t.professionalTitle ?? "", specialization: t.specialization ?? "", licenseNumber: t.licenseNumber ?? "", licenseExpiresAt: t.licenseExpiresAt ?? "", supervisorName: t.supervisorName ?? "", supervisorLicenseNumber: t.supervisorLicenseNumber ?? "", bio: t.bio ?? "", clinicAddress: t.clinicAddress ?? "", hasVrHeadset: t.hasVrHeadset == null ? "" : t.hasVrHeadset ? "yes" : "no" });
  }, [data]);
  const licenseLocked = data ? !["INCOMPLETE", "REJECTED"].includes(data.therapist.verificationStatus) : false;
  const field = (key: string, label: string, props: Record<string, unknown> = {}) => (
    <label className="th-field"><span>{label}</span><input value={form[key] ?? ""} onChange={(e) => { setForm({ ...form, [key]: e.target.value }); setMessage(null); }} {...props} /></label>
  );
  async function submit(event: FormEvent) {
    event.preventDefault(); setBusy(true); setMessage(null);
    const nullable = (v?: string) => (v?.trim() ? v.trim() : null);
    try {
      await api("/profile", {
        method: "PATCH",
        body: {
          firstName: form.firstName?.trim(), lastName: form.lastName?.trim(), phone: nullable(form.phone),
          professionalTitle: nullable(form.professionalTitle), specialization: nullable(form.specialization), bio: nullable(form.bio), clinicAddress: nullable(form.clinicAddress),
          hasVrHeadset: form.hasVrHeadset === "" ? null : form.hasVrHeadset === "yes",
          ...(licenseLocked ? {} : { licenseNumber: nullable(form.licenseNumber), licenseExpiresAt: nullable(form.licenseExpiresAt), supervisorName: nullable(form.supervisorName), supervisorLicenseNumber: nullable(form.supervisorLicenseNumber) }),
        },
      });
      await refresh(); await reload(); setMessage({ kind: "success", text: tr("Your profile was saved.") });
    } catch (err) { setMessage({ kind: "error", text: errorMessage(err) }); } finally { setBusy(false); }
  }
  return (
    <Shell user={user} back="/therapist/settings" tab="settings">
      {loading && <Loading />}
      {error && <ErrorState error={error} onRetry={reload} />}
      {data && (
        <form className="th-form th-form--wide" onSubmit={submit} noValidate>
          <Heading kicker={tr("PERSONAL INFORMATION")} title={tr("Edit profile")} />
          <div className="th-form-grid">
            {field("firstName", tr("First name"), { autoComplete: "given-name", required: true })}
            {field("lastName", tr("Last name"), { autoComplete: "family-name", required: true })}
          </div>
          <label className="th-field"><span>{tr("Email")}</span><input value={data.user.email} readOnly aria-describedby="email-note" /></label>
          <p id="email-note" className="th-fineprint">{tr("To change your email, contact support from the Support page.")}</p>
          {field("phone", tr("Phone"), { type: "tel", autoComplete: "tel", placeholder: "+20 100 000 0000" })}
          <h2 className="th-section-label">{tr("PROFESSIONAL DETAILS")}</h2>
          {field("professionalTitle", tr("Professional title"), { placeholder: tr("e.g. Clinical psychologist") })}
          {field("specialization", tr("Specialization"), { placeholder: tr("e.g. Anxiety and phobias") })}
          {field("licenseNumber", tr("License number"), { readOnly: licenseLocked, "aria-describedby": licenseLocked ? "license-note" : undefined })}
          {field("licenseExpiresAt", tr("License valid until"), { type: "date", readOnly: licenseLocked })}
          <div className="th-form-grid">
            {field("supervisorName", tr("Supervisor's name (only if you must work under supervision)"), { readOnly: licenseLocked, maxLength: 120 })}
            {field("supervisorLicenseNumber", tr("Supervisor's license number"), { readOnly: licenseLocked, maxLength: 60 })}
          </div>
          {licenseLocked && <p id="license-note" className="th-fineprint">{tr("Your license and supervisor are locked during and after verification.")}</p>}
          {field("clinicAddress", tr("Clinic address"), { autoComplete: "street-address" })}
          <label className="th-field"><span>{tr("About you")}</span><textarea className="th-textarea" rows={4} value={form.bio ?? ""} maxLength={1500} onChange={(e) => setForm({ ...form, bio: e.target.value })} placeholder={tr("Your approach and experience, shown to your patients.")} /></label>
          <label className="th-field"><span>{tr("Do you have a VR headset?")}</span>
            <select className="th-select" value={form.hasVrHeadset ?? ""} onChange={(e) => setForm({ ...form, hasVrHeadset: e.target.value })}><option value="">{tr("Not specified")}</option><option value="yes">{tr("Yes")}</option><option value="no">{tr("No")}</option></select>
          </label>
          {message && <Notice kind={message.kind}>{message.text}</Notice>}
          <button className="th-button th-button--light" disabled={busy}>{busy ? tr("Saving…") : tr("Save changes")}</button>
        </form>
      )}
    </Shell>
  );
}

export function SettingsRow({ icon, label, href, onClick, soon, danger }: { icon: ReactNode; label: string; href?: string; onClick?: () => void; soon?: boolean; danger?: boolean }) {
  const content = <><span className="th-settings-icon">{icon}</span><span className="th-settings-label">{label}</span>{soon ? <span className="th-tag">{tr("Coming soon")}</span> : !danger && <ChevronRightIcon className="th-row-chevron" />}</>;
  if (soon) return <li><div className="th-settings-row is-disabled" aria-disabled="true">{content}</div></li>;
  if (href) return <li><Link className="th-settings-row" href={href}>{content}</Link></li>;
  return <li><button type="button" className={`th-settings-row${danger ? " is-danger" : ""}`} onClick={onClick}>{content}</button></li>;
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
              <SettingsRow icon={<PersonIcon />} label={tr("Personal information")} href="/therapist/profile" />
              <SettingsRow icon={<ShieldIcon />} label={tr("Verification")} href="/therapist/verification" />
            </ul></section>
            <section><h2 className="th-section-label">{tr("PREFERENCES")}</h2><ul className="th-settings-list">
              <SettingsRow icon={<BellIcon />} label={tr("Notifications")} href="/therapist/notifications" />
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
            <TwoStepForm user={user} />
            <ChangePasswordForm />
          </div>
        </div>
      </div>
    </Shell>
  );
}

/* ================================================================== patients */

function Patients({ user, search }: { user: SessionUser; search: URLSearchParams }) {
  const { data, error, loading, reload } = useApi<{ patients: PatientRow[] }>("/therapist/patients");
  const [query, setQuery] = useState(""); const [filter, setFilter] = useState<"all" | "active" | "waiting">("all");
  const [code, setCode] = useState(""); const [busy, setBusy] = useState(false); const [formError, setFormError] = useState("");
  const codeRef = useRef<HTMLInputElement>(null);
  const verified = user.therapistVerificationStatus === "APPROVED";
  useEffect(() => { if (window.location.hash === "#add-patient") codeRef.current?.focus(); }, []);
  const rows = data?.patients ?? [];
  const q = query.trim().toLowerCase();
  const shown = rows.filter((p) => (filter === "all" || (filter === "active" ? p.status === "ACTIVE" : p.status === "PENDING")) && (!q || [p.name, p.patientCode].some((v) => v?.toLowerCase().includes(q))));
  const digits = code.replace(/\D/g, "");
  async function submit(event: FormEvent) {
    event.preventDefault(); setFormError(""); setBusy(true);
    try { const r = await api<{ link: { linkId: string } }>("/therapist/patients/requests", { body: { patientCode: digits } }); navigate(`/therapist/patients/requests/${r.link.linkId}`); }
    catch (err) { setFormError(errorMessage(err)); } finally { setBusy(false); }
  }
  return (
    <Shell user={user} tab="patients">
      <div className="th-wide">
        <Heading kicker={tr("PATIENTS")} title={tr("Your patients")}>{tr("Organize the people you support. Their privacy stays in their hands.")}</Heading>
        {search.get("cancelled") === "1" && <Notice kind="success">{tr("Request cancelled. The patient won't see it anymore.")}</Notice>}
        {search.get("removed") === "1" && <Notice kind="success">{tr("Patient removed. Their upcoming sessions with you were cancelled.")}</Notice>}
        {search.get("removed") === "ended" && <Notice kind="success">{tr("The patient was removed and the running session ended. If they are wearing the headset, help them take it off.")}</Notice>}
        {search.get("removed") === "silent" && <Notice kind="error">{tr("The patient was removed, but the headset didn't answer. Take the headset off the patient now.")}</Notice>}
        <div className="th-columns">
          <section className="th-panel" aria-label={tr("Patient list")}>
            <label className="th-search"><SearchIcon /><span className="th-sr">{tr("Search patients")}</span><input type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder={tr("Search by name or patient code")} /></label>
            <div className="th-chip-row" role="group" aria-label={tr("Filter patients")}>
              <Chip active={filter === "all"} onClick={() => setFilter("all")}>{tr("All")}</Chip>
              <Chip active={filter === "active"} onClick={() => setFilter("active")}>{tr("Active")} · {rows.filter((r) => r.status === "ACTIVE").length}</Chip>
              <Chip active={filter === "waiting"} onClick={() => setFilter("waiting")}>{tr("Waiting")} · {rows.filter((r) => r.status === "PENDING").length}</Chip>
            </div>
            {loading && <Loading />}
            {error && <ErrorState error={error} onRetry={reload} />}
            {data && shown.length === 0 && <p className="th-empty">{rows.length ? tr("No patients match your search.") : tr("No patients yet. Ask your patient for their 9-digit code and send a request.")}</p>}
            <ul className="th-rows">
              {shown.map((p) => (
                <li key={p.linkId}>
                  <Link className="th-row th-row--link" href={p.status === "PENDING" ? `/therapist/patients/requests/${p.linkId}` : `/therapist/patients/${p.patientId}`}>
                    <div>
                      <strong>{patientLabel(p)}</strong>
                      <span>{p.status === "PENDING" ? tr("Request sent {0} · Waiting for the patient to accept", [timeAgo(p.requestedAt)]) : p.nextSession ? tr("Next session {0}", [formatDateTime(p.nextSession.scheduledAt)]) : p.lastSessionAt ? tr("Last session {0}", [formatDate(p.lastSessionAt)]) : tr("{0} completed sessions", [p.completedSessions])}</span>
                    </div>
                    <span className={`th-chip${p.status === "PENDING" ? " is-muted" : ""}`}>{p.status === "PENDING" ? tr("Pending") : tr("Open")}</span>
                  </Link>
                </li>
              ))}
            </ul>
          </section>
          <section className="th-panel" id="add-patient" aria-labelledby="add-title">
            <h2 id="add-title">{tr("Add a patient")}</h2>
            {!verified && <p className="th-muted">{tr("You can send requests once your profile is verified.")}{" "}<Link href="/therapist/verification">{tr("Open verification")}</Link></p>}
            <form className="th-add-form" onSubmit={submit} noValidate>
              <label className="th-field"><span>{tr("Enter patient code")}</span>
                <input ref={codeRef} inputMode="numeric" autoComplete="off" maxLength={11} value={code} placeholder={tr("9-digit code, e.g. 123456789")} disabled={!verified}
                  onChange={(e) => { setCode(e.target.value.replace(/[^\d ]/g, "")); setFormError(""); }} aria-invalid={!!formError} aria-describedby="code-help" />
              </label>
              <p id="code-help" className="th-fineprint">{tr("Patients find their code at the top of their MindScene dashboard.")}</p>
              <Notice kind="error">{formError}</Notice>
              <button className="th-button th-button--primary" disabled={!verified || busy || digits.length !== 9}>{busy ? tr("Sending…") : <>{tr("Send access request")}{" "}<span className="arrow" aria-hidden="true">→</span></>}</button>
            </form>
            <div className="th-note"><span className="th-kicker">{tr("PRIVACY")}</span><p>{tr("You see a patient’s data only after they accept. They can remove your access at any time.")}</p></div>
          </section>
        </div>
      </div>
    </Shell>
  );
}

type LinkDetail = { linkId: string; status: "PENDING" | "ACTIVE" | "DECLINED" | "CANCELLED" | "REVOKED"; requestedAt: string; respondedAt: string | null; patientCode: string | null; patientId: string | null; name: string | null };

function RequestStatus({ user, linkId }: { user: SessionUser; linkId: string }) {
  const { data, error, loading, reload } = useApi<{ link: LinkDetail }>(`/therapist/patients/requests/${linkId}`);
  const [confirming, setConfirming] = useState(false); const [busy, setBusy] = useState(false); const [actionError, setActionError] = useState("");
  const link = data?.link;
  async function cancel() {
    setBusy(true);
    try { await api(`/therapist/patients/requests/${linkId}`, { method: "DELETE" }); navigate("/therapist/patients?cancelled=1"); }
    catch (err) { setActionError(errorMessage(err)); setConfirming(false); } finally { setBusy(false); }
  }
  return (
    <Shell user={user} tab="patients">
      {loading && <div className="th-narrow"><Loading /></div>}
      {error && <div className="th-narrow"><ErrorState error={error} onRetry={reload} /></div>}
      {link?.status === "PENDING" && (
        <div className="th-narrow">
          <Heading kicker={tr("PATIENT ACCESS")} title={tr("Waiting for accept")}>{tr("We've asked the patient to approve access to their data. You'll be notified when they respond.")}</Heading>
          <dl className="th-card th-details">
            <div><dt>{tr("PATIENT CODE")}</dt><dd className="th-code">{link.patientCode}</dd></div>
            <div><dt>{tr("STATUS")}</dt><dd>{tr("Waiting for the patient")}</dd></div>
            <div><dt>{tr("REQUEST SENT")}</dt><dd>{timeAgo(link.requestedAt)}</dd></div>
          </dl>
          <p className="th-fineprint th-center">{tr("The patient gets a notification and can accept or deny.")}</p>
          <Notice kind="error">{actionError}</Notice>
          <button type="button" className="th-button th-button--outline" onClick={() => setConfirming(true)}>{tr("Cancel request")}</button>
        </div>
      )}
      {link && link.status !== "PENDING" && (
        <div className="th-result">
          <span className={`th-result-badge${link.status === "ACTIVE" ? "" : " is-denied"}`}>{link.status === "ACTIVE" ? <CheckIcon /> : <CloseIcon />}</span>
          <span className="th-kicker">{tr("PATIENT ACCESS")}</span>
          <h1>{link.status === "ACTIVE" ? tr("Access granted!") : link.status === "DECLINED" ? tr("Access denied") : tr("Request closed")}</h1>
          <p>{link.status === "ACTIVE" ? tr("{0} accepted your request.", [link.name]) : link.status === "DECLINED" ? tr("Patient #{0} denied your request.", [link.patientCode]) : tr("This request is no longer active.")}</p>
          {link.status === "ACTIVE" && link.patientId
            ? <Link className="th-button th-button--primary" href={`/therapist/patients/${link.patientId}`}>{tr("Open patient profile")}{" "}<span className="arrow" aria-hidden="true">→</span></Link>
            : <Link className="th-button th-button--light" href="/therapist">{tr("Back to dashboard")}{" "}<span className="arrow" aria-hidden="true">→</span></Link>}
        </div>
      )}
      {confirming && (
        <ConfirmDialog title={tr("Cancel this request?")} cancelLabel={tr("Keep waiting")} confirmLabel={tr("Yes, cancel request")} busy={busy} onCancel={() => setConfirming(false)} onConfirm={cancel}>{tr("The patient won’t see this request anymore. You can send a new one at any time.")}</ConfirmDialog>
      )}
    </Shell>
  );
}

type PatientDetail = { patient: { id: string; name: string; email: string; patientCode: string | null; linkedSince: string | null; sharesProfile: boolean; profile: { gender: string | null; dateOfBirth: string | null; supportPreferences: string[] } | null; exposurePreferences: ExposurePreferences | null }; sessions: TherapySession[] };

function PatientPage({ user, patientId }: { user: SessionUser; patientId: string }) {
  const { data, error, loading, reload } = useApi<PatientDetail>(`/therapist/patients/${patientId}`);
  const [confirming, setConfirming] = useState(false); const [busy, setBusy] = useState(false); const [actionError, setActionError] = useState("");
  const completed = data?.sessions.filter((s) => s.status === "COMPLETED") ?? [];
  const measured = completed.filter((s) => s.anxietyBefore != null && s.anxietyAfter != null);
  async function remove() {
    setBusy(true);
    try { const r = await api<{ sessionEnded: boolean; headsetSilent: boolean }>(`/therapist/patients/${patientId}`, { method: "DELETE" }); navigate(`/therapist/patients?removed=${r.headsetSilent ? "silent" : r.sessionEnded ? "ended" : "1"}`); }
    catch (err) { setActionError(errorMessage(err)); setConfirming(false); } finally { setBusy(false); }
  }
  return (
    <Shell user={user} tab="patients" back="/therapist/patients">
      {loading && <div className="th-narrow"><Loading /></div>}
      {error && <div className="th-narrow"><ErrorState error={error} onRetry={reload} /></div>}
      {data && (
        <div className="th-wide">
          <Heading kicker={tr("PATIENT DATA")} title={data.patient.name} actions={<><Link className="th-button th-button--light th-button--small" href={`/therapist/patients/${patientId}/progress`}>{tr("Progress and homework")}</Link><Link className="th-button th-button--primary th-button--small" href={`/therapist/sessions/new?patient=${patientId}`}>{tr("New session")}</Link></>}>
            {data.patient.linkedSince ? tr("Connected since {0}", [formatDate(data.patient.linkedSince)]) : tr("Connected")}
          </Heading>
          <SafetyFlags patientId={patientId} />
          <div className="th-columns th-columns--even">
            <div className="th-stack-col">
              <dl className="th-light-card th-patient-details">
                <div><dt>{tr("PATIENT CODE")}</dt><dd>{data.patient.patientCode}</dd></div>
                <div><dt>{tr("EMAIL")}</dt><dd className="th-break">{data.patient.email}</dd></div>
                {data.patient.profile && <>
                  <div><dt>{tr("GENDER")}</dt><dd>{data.patient.profile.gender ? tr(data.patient.profile.gender) : tr("Not specified")}</dd></div>
                  <div><dt>{tr("DATE OF BIRTH")}</dt><dd>{data.patient.profile.dateOfBirth ? formatDate(data.patient.profile.dateOfBirth) : tr("Not specified")}</dd></div>
                  <div className="th-span"><dt>{tr("LOOKING FOR SUPPORT WITH")}</dt><dd>{data.patient.profile.supportPreferences.length ? data.patient.profile.supportPreferences.map((x) => tr(x)).join(", ") : tr("Not specified")}</dd></div>
                </>}
              </dl>
              {!data.patient.sharesProfile && <p className="th-fineprint">{tr("This patient hasn't chosen to share their profile details (gender, date of birth, support preferences).")}</p>}
              <FearProfileCard patientId={patientId} canEdit={user.therapistVerificationStatus === "APPROVED"} />
              <section className="th-card">
                <h2 className="th-section-label">{tr("EXPOSURE PREFERENCES")}</h2>
                {data.patient.exposurePreferences ? <ul className="cl-plain">
                  <li>{data.patient.exposurePreferences.pace === "GENTLE" ? tr("Prefers a gentle pace") : tr("Comfortable with the usual pace")}</li>
                  {data.patient.exposurePreferences.calmWater && <li>{tr("Prefers calm water at first")}</li>}
                  {data.patient.exposurePreferences.reassurance.length > 0 && <li>{tr("Finds these reassuring: {0}", [REASSURANCE.filter((r) => data.patient.exposurePreferences!.reassurance.includes(r.key)).map((r) => tr(r.label)).join(tr(", "))])}</li>}
                </ul> : <p className="th-muted">{tr("The patient hasn't set any preferences.")}</p>}
              </section>
              <section className="th-card">
                <h2 className="th-section-label">{tr("ANXIETY IN COMPLETED SESSIONS (0–10)")}</h2>
                {measured.length === 0 ? <p className="th-muted">{tr("Recorded before and after each completed session. Nothing recorded yet.")}</p> : (
                  <ul className="th-trend">{measured.slice(0, 8).map((s) => (
                    <li key={s.id}><span>{formatDate(s.endedAt ?? s.scheduledAt)}</span>
                      <span className="th-trend-bar" aria-label={tr("Before {0}, after {1}", [s.anxietyBefore, s.anxietyAfter])}><i style={{ width: `${s.anxietyBefore! * 10}%` }} className="is-before" /><i style={{ width: `${s.anxietyAfter! * 10}%` }} className="is-after" /></span>
                      <strong>{fromTo(s.anxietyBefore!, s.anxietyAfter!)}</strong></li>
                  ))}</ul>
                )}
                {measured.length > 0 && <p className="th-fineprint"><span className="th-legend is-before" />{" "}{tr("Before")}{" "}<span className="th-legend is-after" />{" "}{tr("After")}</p>}
              </section>
            </div>
            <section className="th-panel th-panel--auto" aria-labelledby="history-title">
              <div className="th-panel-head"><h2 id="history-title">{tr("Session history")}</h2><span className="th-tag">{tr("{0} completed", [completed.length])}</span></div>
              {data.sessions.length === 0 && <p className="th-empty">{tr("No sessions with this patient yet.")}</p>}
              <ul className="th-rows">
                {data.sessions.map((s) => (
                  <li key={s.id}><Link className="th-row th-row--link" href={`/therapist/sessions/${s.id}`}>
                    <div><strong>{formatDateTime(s.scheduledAt)}</strong><span>{(s.scene && tr(s.scene.name)) ?? tr("No scene")} · {tr("{0} min", [s.plannedMinutes])}</span></div>
                    <SessionStatusBadge status={s.status} />
                  </Link></li>
                ))}
              </ul>
            </section>
          </div>
          <Notice kind="error">{actionError}</Notice>
          <button type="button" className="th-text-button th-danger-link" onClick={() => setConfirming(true)}>{tr("Remove patient from your list")}</button>
        </div>
      )}
      {confirming && (
        <ConfirmDialog title={tr("Remove this patient?")} confirmLabel={tr("Yes, remove")} busy={busy} onCancel={() => setConfirming(false)} onConfirm={remove}>{tr("You'll lose access to their data and their upcoming sessions with you will be cancelled. A session that is running ends now, and the headset goes to its calm state. To work together again, you'll need to send a new request.")}</ConfirmDialog>
      )}
    </Shell>
  );
}

/* ================================================================== scenes */

function SceneLibrary({ user }: { user: SessionUser }) {
  const { data, error, loading, reload } = useApi<{ scenes: Scene[] }>("/scenes");
  const [open, setOpen] = useState<string | null>(null);
  return (
    <Shell user={user} tab="vr">
      <div className="th-wide">
        <Heading kicker={tr("VR SCENE LIBRARY")} title={tr("Choose an environment")}>{tr("Pick a scene for a session and set where the exposure starts. Settings are applied by the MindScene VR application.")}</Heading>
        {loading && <Loading />}
        {error && <ErrorState error={error} onRetry={reload} />}
        <ul className="th-scene-grid">
          {data?.scenes.map((scene) => (
            <li key={scene.id} className="th-scene-card">
              <SceneArt slug={scene.slug} />
              <div className="th-scene-body">
                <span className="th-kicker">{tr(scene.category).toUpperCase()}</span>
                <h2>{tr(scene.name)}</h2>
                <p>{tr(scene.summary)}</p>
                <p className="th-muted"><strong>{tr("Purpose:")}</strong> {tr(scene.therapeuticPurpose)}</p>
                <button type="button" className="th-text-button" aria-expanded={open === scene.id} onClick={() => setOpen(open === scene.id ? null : scene.id)}>{open === scene.id ? tr("Hide settings") : tr("Available settings ({0})", [scene.parameters.filter((p) => !p.object).length])}</button>
                {open === scene.id && (
                  <dl className="th-param-list">{scene.parameters.filter((p) => !p.object).map((p) => (
                    <div key={p.key}><dt>{tr(p.label)}</dt><dd>{p.type === "number" ? tr("{0}–{1}{2}, default {3}", [p.min, p.max, p.unit ? ` ${tr(p.unit)}` : "", formatValue(p, p.default)]) : p.type === "enum" ? p.options.map((o) => tr(o.label)).join(" / ") : tr("On / Off, default {0}", [formatValue(p, p.default)])}</dd></div>
                  ))}</dl>
                )}
                {scene.headsetAvailable
                  ? <Link className="th-button th-button--primary" href={`/therapist/sessions/new?scene=${scene.id}`}>{tr("Use in a new session")}{" "}<span className="arrow" aria-hidden="true">→</span></Link>
                  : <p className="th-fineprint"><span className="th-tag">{tr("Coming soon")}</span> {tr("This scene isn't available for sessions yet.")}</p>}
              </div>
            </li>
          ))}
        </ul>
        <p className="th-demo-note">{tr("More scenes will appear here as they are added to the VR application.")}</p>
      </div>
    </Shell>
  );
}

/* ================================================================== new session */

function NewSession({ user, search }: { user: SessionUser; search: URLSearchParams }) {
  const patients = useApi<{ patients: PatientRow[] }>("/therapist/patients");
  const scenes = useApi<{ scenes: Scene[] }>("/scenes");
  const [patientId, setPatientId] = useState(search.get("patient") ?? "");
  const [sceneId, setSceneId] = useState(search.get("scene") ?? "");
  const [when, setWhen] = useState(() => { const d = new Date(Date.now() + 24 * 3600_000); d.setMinutes(0, 0, 0); return toLocalInput(d); });
  const [minutes, setMinutes] = useState(20); const [goal, setGoal] = useState("");
  const [config, setConfig] = useState<SceneConfig>({});
  const [start, setStart] = useState<{ sceneId: string; level: number } | null>(null); // from a suggestion
  const [shownFor, setShownFor] = useState("");
  const [busy, setBusy] = useState(false); const [error, setError] = useState("");
  const active = (patients.data?.patients ?? []).filter((p) => p.status === "ACTIVE");
  const scene = scenes.data?.scenes.find((s) => s.id === sceneId && s.headsetAvailable);
  // An approved recommendation fills in the scene and its settings.
  const recId = search.get("recommendation");
  const progress = useApi<{ recommendations: Recommendation[] }>(recId && search.get("patient") ? `/therapist/patients/${search.get("patient")}/progress` : null);
  const found = progress.data?.recommendations.find((r) => r.id === recId && (r.status === "APPROVED" || r.status === "MODIFIED") && !r.appliedSessionId);
  const plan = found && patientId === found.patient.id ? found : undefined;
  const planScene = plan?.scene.id;
  useEffect(() => { if (planScene) setSceneId(planScene); }, [planScene]);
  useEffect(() => { if (scene) setConfig(plan && scene.id === plan.scene.id ? { ...defaultsOf(scene.parameters), ...plan.baseConfig, ...plan.finalChanges } : { ...defaultsOf(scene.parameters), ...(start?.sceneId === scene.id && scene.parameters.some((p) => p.key === "exposureStage") ? { exposureStage: start.level } : {}) }); }, [scene, plan, start]);
  const verified = user.therapistVerificationStatus === "APPROVED";
  async function submit(event: FormEvent) {
    event.preventDefault(); setError("");
    if (!patientId) { setError(tr("Choose a patient.")); return; }
    const date = new Date(when);
    if (Number.isNaN(date.getTime()) || date.getTime() < Date.now()) { setError(tr("Choose a date and time in the future.")); return; }
    setBusy(true);
    try {
      const r = await api<{ session: TherapySession }>("/sessions", { body: { patientId, scheduledAt: date.toISOString(), plannedMinutes: minutes, ...(goal.trim() ? { goal: goal.trim() } : {}), ...(sceneId ? { sceneId, sceneConfig: config } : {}), ...(plan && sceneId === plan.scene.id ? { recommendationId: plan.id } : {}), ...(sceneId && !plan && shownFor === patientId ? { suggestionsShown: true } : {}) } });
      navigate(`/therapist/sessions/${r.session.id}`);
    } catch (err) { setError(errorMessage(err)); } finally { setBusy(false); }
  }
  return (
    <Shell user={user} tab="sessions" back="/therapist/schedule">
      <form className="th-wide" onSubmit={submit} noValidate>
        <Heading kicker={tr("NEW SESSION")} title={tr("Plan a session")}>{tr("Choose the patient, time and scene. You can change the plan until the session starts.")}</Heading>
        {!verified && <VerificationBanner status={user.therapistVerificationStatus ?? "INCOMPLETE"} />}
        {(patients.loading || scenes.loading) && <Loading />}
        {patients.error && <ErrorState error={patients.error} onRetry={patients.reload} />}
        {patients.data && active.length === 0 && <Notice kind="info">{tr("You don't have any active patients yet.")}{" "}<Link href="/therapist/patients#add-patient">{tr("Add a patient")}</Link>{" "}{tr("first.")}</Notice>}
        {active.some((p) => p.patientId === patientId) && <SafetyFlags key={patientId} patientId={patientId} />}
        <div className="th-columns">
          <section className="th-panel th-panel--auto">
            <h2>{tr("Details")}</h2>
            <label className="th-field"><span>{tr("Patient")}</span>
              <select className="th-select" value={patientId} onChange={(e) => { setPatientId(e.target.value); setStart(null); }} required>
                <option value="">{tr("Choose a patient")}</option>
                {active.map((p) => <option key={p.patientId} value={p.patientId!}>{p.name} · {`\u2066#${p.patientCode}\u2069`}</option>)}
              </select>
            </label>
            <div className="th-form-grid">
              <label className="th-field"><span>{tr("Date and time")}</span><input type="datetime-local" value={when} min={toLocalInput(new Date())} onChange={(e) => setWhen(e.target.value)} required /></label>
              <label className="th-field"><span>{tr("Planned length")}</span>
                <select className="th-select" value={minutes} onChange={(e) => setMinutes(Number(e.target.value))}>{[10, 15, 20, 30, 45, 60].map((m) => <option key={m} value={m}>{tr("{0} min", [m])}</option>)}</select>
              </label>
            </div>
            <label className="th-field"><span>{tr("Goal for the session (private)")}</span><textarea className="th-textarea" rows={3} maxLength={500} value={goal} onChange={(e) => setGoal(e.target.value)} placeholder={tr("e.g. Start 6 m from the pool and move closer if anxiety is 5 or lower.")} /></label>
          </section>
          <section className="th-panel th-panel--auto">
            <h2>{tr("Scene")}</h2>
            {!plan && active.some((p) => p.patientId === patientId) && <><SceneSuggestions key={patientId} patientId={patientId} canEdit={verified} sceneId={sceneId} onShown={setShownFor} onChoose={(s) => { setSceneId(s.scene.id); setStart({ sceneId: s.scene.id, level: s.startLevel }); }} /><h3 className="th-subtitle">{tr("All scenes")}</h3></>}
            <div className="th-scene-pick" role="radiogroup" aria-label={tr("Scene")}>
              {scenes.data?.scenes.filter((s) => s.headsetAvailable).map((s) => (
                <button key={s.id} type="button" role="radio" aria-checked={sceneId === s.id} className={`th-scene-option${sceneId === s.id ? " is-active" : ""}`} onClick={() => { setSceneId(s.id); setStart(null); }}>
                  <SceneArt slug={s.slug} /><span><strong>{tr(s.name)}</strong><small>{tr(s.summary)}</small></span>
                </button>
              ))}
              <button type="button" role="radio" aria-checked={sceneId === ""} className={`th-scene-option th-scene-option--none${sceneId === "" ? " is-active" : ""}`} onClick={() => setSceneId("")}><span><strong>{tr("Decide later")}</strong><small>{tr("Choose the scene before the session starts.")}</small></span></button>
            </div>
            {scene && <><h3 className="th-subtitle">{tr("Starting settings")}</h3>{plan && scene.id === plan.scene.id && <Notice kind="info">{tr("Filled in from the plan you approved.")}</Notice>}<SceneConfigEditor key={scene.id} slug={scene.slug} parameters={scene.parameters} value={config} onChange={setConfig} /></>}
            {scene && patientId && <GateNote patientId={patientId} sceneId={scene.id} level={exposureLevel(scene.parameters, config)} />}
          </section>
        </div>
        <Notice kind="error">{error}</Notice>
        <button className="th-button th-button--primary th-button--cta" disabled={busy || !verified || !active.length}>{busy ? tr("Creating…") : tr("Create session")}</button>
      </form>
    </Shell>
  );
}

/** Says early whether the chosen level is open. The server checks it again when the session starts. */
function GateNote({ patientId, sceneId, level }: { patientId: string; sceneId: string; level: number }) {
  const { data } = useApi<{ gate: Gate }>(`/therapist/patients/${patientId}/gate?sceneId=${sceneId}&level=${level}`);
  if (!data || data.gate.targetLevel !== level || data.gate.allowed) return null;
  return <div className="cl-gate-note" role="status"><strong>{tr("Level {0} isn't open yet", [level])}</strong><GateCriteria gate={data.gate} /><p className="th-fineprint">{tr("You can still plan it. To start, you'll need to record a reason.")}</p></div>;
}

/** An approved plan that isn't in a session yet, offered on the patient's next scheduled session. */
function ApprovedPlan({ session, onApplied }: { session: TherapySession; onApplied: (r: { session: TherapySession }) => void }) {
  const { data, reload } = useApi<{ recommendations: Recommendation[] }>(`/therapist/patients/${session.patient!.id}/progress`);
  const { guard, dialog } = useStageGate();
  const [busy, setBusy] = useState(false); const [error, setError] = useState("");
  const rec = data?.recommendations.find((r) => (r.status === "APPROVED" || r.status === "MODIFIED") && !r.appliedSessionId);
  if (!rec) return null;
  async function apply() {
    setBusy(true); setError("");
    try {
      await guard((overrideReason) => api(`/therapist/recommendations/${rec!.id}/apply`, { body: { sessionId: session.id, ...(overrideReason ? { overrideReason } : {}) } }));
      onApplied(await api<{ session: TherapySession }>(`/sessions/${session.id}`)); void reload();
    } catch (err) { if (!(err instanceof OverrideCancelled)) setError(errorMessage(err)); } finally { setBusy(false); }
  }
  return (
    <section className="th-panel th-panel--auto">
      <h2>{tr("Approved plan")}</h2>
      <p className="th-muted">{tr("You approved a plan for {0}, level {1}. Using it replaces this session's scene and settings.", [tr(rec.scene.name), rec.approvedLevel ?? rec.proposedLevel])}</p>
      <Notice kind="error">{error}</Notice>
      <button type="button" className="th-button th-button--light th-button--small" disabled={busy} onClick={apply}>{busy ? tr("Saving…") : tr("Use it in this session")}</button>
      {dialog}
    </section>
  );
}

/* ================================================================== session workspace */

type SessionEvent = { id: string; source: string; type: string; payload: Record<string, unknown> | null; createdAt: string };
type Command = { id: string; origin: string; instruction: string | null; changes: { parameter: string; value: unknown; previous: unknown; harder?: boolean }[]; status: string; createdAt: string; failureReason: string | null; expiresInSeconds?: number };

const EVENT_TEXT: Record<string, string> = {
  "session.created": "Session created", "session.started": "Session started", "session.completed": "Session completed", "session.cancelled": "Session cancelled",
  "vr.pairing_code_issued": "Pairing code created", "vr.connected": "VR application connected", "vr.reconnected": "VR application reconnected",
  "vr.disconnected": "VR application disconnected", "vr.disconnected_by_therapist": "You disconnected the VR application", "vr.connection_lost": "Connection to the VR application lost",
  "vr.state_changed": "VR application state changed", "command.approved": "Scene change sent", "command.rejected": "Proposed change rejected",
  "command.applied": "VR application applied a scene change", "command.failed": "VR application could not apply a change", "command.unconfirmed": "No answer from the VR application to a change", "session.unfinished": "Session was never closed",
  "vr.scene.loaded": "Scene loaded in VR", "vr.scene.started": "Scene started in VR", "vr.scene.paused": "Scene paused in VR", "vr.scene.resumed": "Scene resumed in VR",
  "vr.scene.stopped": "Scene stopped in VR", "vr.patient.stop_requested": "Patient asked to stop", "vr.parameter.applied": "Setting applied in VR", "vr.error": "VR application reported an error",
  "vr.suds.reported": "Patient rated distress", "vr.stage.changed": "Exposure stage changed", "vr.stage.summary": "Stage finished",
  "vr.cybersickness.reported": "Patient reported how their body feels", "vr.patient.interaction": "Patient interacted with the water",
  "vr.briefing.completed": "Breathing briefing completed", "vr.consent.confirmed": "Patient confirmed they are ready", "vr.safe_state.entered": "Headset went to its calm state",
  "session.killed": "Emergency stop", "consent.withdrawn": "Consent withdrawn", "session.access_ended": "Session ended with the access", "vr.key_revoked": "Headset blocked", "command.expired": "Scene change expired",
  "therapist.disconnected": "Your page lost its connection", "therapist.reconnected": "Your page is connected again",
};
const INTERACTION_TEXT: Record<string, string> = { touched_water: "touched the water", held_float: "took hold of the float", released_float: "let go of the float", entered_water: "stepped into the water", sat_at_edge: "sat at the edge" };

/** Extra detail for VR events, so the activity list reads on its own. */
function eventDetail(e: Pick<SessionEvent, "type" | "payload">): string {
  const p = e.payload ?? {};
  switch (e.type) {
    case "vr.state_changed": return p.state ? `: ${tr(String(p.state))}` : "";
    case "vr.suds.reported": return typeof p.suds === "number" ? `: ${p.suds} / 100` : "";
    case "vr.stage.changed": return typeof p.to === "number" ? tr(": stage {0}{1}", [p.to, p.label ? ` (${tr(String(p.label))})` : ""]) : "";
    case "vr.stage.summary": return typeof p.stage === "number" ? tr(": stage {0}, {1}{2}", [p.stage, formatSeconds(Number(p.seconds ?? 0)), typeof p.sudsPeak === "number" ? tr(", peak {0}", [p.sudsPeak]) : ""]) : "";
    case "vr.cybersickness.reported": return p.level ? `: ${tr(String(p.level))}` : "";
    case "vr.patient.interaction": return p.kind ? `: ${tr(INTERACTION_TEXT[String(p.kind)] ?? String(p.kind))}` : "";
    case "vr.parameter.applied": return p.parameter ? `: ${String(p.parameter)}` : "";
    default: return "";
  }
}
const eventText = (e: Pick<SessionEvent, "type" | "payload">) => tr(EVENT_TEXT[e.type] ?? e.type) + eventDetail(e);
const NEXT_STEPS = [{ value: "REPEAT", label: "Repeat this level" }, { value: "RAISE", label: "Raise intensity" }, { value: "LOWER", label: "Lower intensity" }, { value: "OTHER", label: "Other (see notes)" }];
/** Example instructions per scene, using only settings that scene has. */
const WATER_TAIL = ["Turn on the breathing guide.", "Ask for a distress rating every minute."];
const EXAMPLES: Record<string, string[]> = {
  "aquaphobia-poolside": ["Take the water out of the pool.", "Make the walls blue.", "Move the patient further away from the pool.", "Reduce the water depth.", "Go back one exposure stage.", "Make the pool hall quieter.", "Make the water calmer and clearer.", ...WATER_TAIL],
  "aquaphobia-sea": ["Move the patient further up the beach.", "Reduce the water depth.", "Go back one exposure stage.", "Make the waves smaller.", "Make the beach quieter.", ...WATER_TAIL],
  "thalassophobia-deep-sea": ["Make the water clearer.", "Make the sea less deep.", "Go back one exposure stage.", "Make the waves smaller.", ...WATER_TAIL],
  "squalophobia-sharks": ["Keep the sharks further away.", "Show fewer sharks.", "Show smaller sharks.", "Go back one exposure stage.", ...WATER_TAIL],
  "acrophobia-heights": ["Move the patient further from the edge.", "Go down a few floors.", "Show the safety rail.", "Reduce the number of people.", "Make the environment quieter."],
};

function AnxietyScale({ value, onChange, label, disabled }: { value: number | null | undefined; onChange: (v: number) => void; label: string; disabled?: boolean }) {
  return (
    <div className="th-anxiety" role="radiogroup" aria-label={label}>
      {Array.from({ length: 11 }, (_, i) => <button key={i} type="button" role="radio" aria-checked={value === i} className={value === i ? "is-active" : ""} disabled={disabled} onClick={() => onChange(i)}>{i}</button>)}
    </div>
  );
}

function SessionPage({ user, sessionId }: { user: SessionUser; sessionId: string }) {
  const { data, error, loading, reload, setData } = useApi<{ session: TherapySession }>(`/sessions/${sessionId}`);
  const scenes = useApi<{ scenes: Scene[] }>("/scenes");
  const events = useApi<{ events: SessionEvent[]; purgedAt?: string | null }>(`/sessions/${sessionId}/events`);
  const commands = useApi<{ commands: Command[] }>(`/sessions/${sessionId}/commands`);
  const s = data?.session;
  const [vrLive, setVrLive] = useState<{ status: VrStatus; lastSeenAt: string | null; deviceName: string | null; clientState: string | null } | null>(null);
  const [pairing, setPairing] = useState<{ code: string; expiresAt: string } | null>(null);
  const [busy, setBusy] = useState(""); const [message, setMessage] = useState<{ kind: "error" | "success"; text: string } | null>(null);
  const [confirm, setConfirm] = useState<"cancel" | "disconnect" | "revoke" | "consent" | null>(null);
  const [stopped, setStopped] = useState<{ result: Stopped; hadHeadset: boolean } | null>(null);
  const [revoked, setRevoked] = useState(false);
  const [offline, setOffline] = useState(false); // live updates are interrupted, so what is shown may be old
  const [dismissed, setDismissed] = useState<string[]>([]); // unanswered changes the therapist has dealt with
  const [proposalSlot, setProposalSlot] = useState<HTMLElement | null>(null); // where the assistant's chat shows a proposal
  const { guard, dialog } = useStageGate();

  // Live updates (VR status, events, command status) over Server-Sent Events.
  useEffect(() => {
    if (!s || s.status === "COMPLETED" || s.status === "CANCELLED") return;
    // A browser gives up on a stream for good when the server answers with an error once (a restart, a proxy). This page
    // must not go on showing an old state, so it opens a new one, reloads what it missed, and says so meanwhile.
    let source: EventSource | undefined; let retry: number | undefined; let stopped = false; let lost = false; let attempts = 0;
    // A dropped network often gives no error at all, so silence counts too: the server sends a ping every 10 s.
    let silence: number | undefined;
    const interrupted = () => { lost = true; setOffline(true); };
    // The stream also ends when the patient removed this therapist: then there is nothing to reconnect to.
    const checkAccess = () => api(`/sessions/${sessionId}`).catch((err: unknown) => { if (!stopped && err instanceof ApiError && (err.status === 403 || err.status === 404)) { stopped = true; window.clearTimeout(retry); setRevoked(true); } });
    const retryLater = () => { void checkAccess(); window.clearTimeout(retry); retry = window.setTimeout(connect, Math.min(1000 * 2 ** attempts++, 10_000)); };
    const heard = () => { window.clearTimeout(silence); silence = window.setTimeout(() => { interrupted(); source?.close(); retryLater(); }, 25_000); };
    const refresh = () => { setVrLive(null); void reload(); void events.reload(); void commands.reload(); };
    const connect = () => {
      heard(); // a new connection that never answers is an interruption as well
      source = new EventSource(`${API_BASE}/api/sessions/${sessionId}/stream`, { withCredentials: true });
      source.addEventListener("vr.status", (e) => {
        const m = JSON.parse((e as MessageEvent).data);
        setVrLive({ status: m.vrStatus, lastSeenAt: m.vrLastSeenAt, deviceName: m.vrDeviceName, clientState: m.vrClientState });
        if (m.vrStatus === "CONNECTED") setPairing(null);
      });
      source.addEventListener("session.event", () => void events.reload());
      source.addEventListener("command.updated", () => { void commands.reload(); void reload(); });
      source.addEventListener("session.updated", () => void reload());
      source.addEventListener("access.revoked", () => { stopped = true; window.clearTimeout(silence); source?.close(); setRevoked(true); }); // the access ended, whoever ended it
      source.addEventListener("hub.resync", refresh); // updates may have been missed
      for (const type of ["ping", "vr.status", "session.event", "command.updated", "session.updated"]) source.addEventListener(type, heard);
      // Tells the server that somebody is really watching. Without it, harder changes wait and the patient is told.
      const present = () => void api(`/sessions/${sessionId}/presence`, { body: {} }).catch(() => {});
      source.addEventListener("ping", present);
      source.onopen = () => { heard(); present(); attempts = 0;
        if (lost) { lost = false; setOffline(false); refresh(); }
        // Starting the session opens a new stream. What the headset sent just before it was open would never be shown.
        else { void reload(); void events.reload(); void commands.reload(); }
      };
      source.onerror = () => {
        if (stopped) return;
        interrupted();
        if (source?.readyState === EventSource.CLOSED) retryLater(); // otherwise the browser reconnects by itself
      };
    };
    connect();
    return () => { stopped = true; window.clearTimeout(retry); window.clearTimeout(silence); source?.close(); setOffline(false); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [s?.status, sessionId]);

  const vr = s?.vr ? { ...s.vr, ...(vrLive ?? {}) } : null;
  const vrStatus: VrStatus = vr?.status ?? "NOT_CONNECTED";

  async function act<T>(key: string, fn: () => Promise<T>, success?: string) {
    setBusy(key); setMessage(null);
    try { const r = await fn(); if (success) setMessage({ kind: "success", text: success }); return r; }
    catch (err) { if (!(err instanceof OverrideCancelled)) setMessage({ kind: "error", text: errorMessage(err) }); return undefined; }
    finally { setBusy(""); }
  }
  const onStopped = (hadHeadset: boolean) => (result: Stopped) => { setStopped({ result, hadHeadset }); setConfirm(null); setPairing(null); setVrLive(null); if (result.session) setData({ session: result.session }); void events.reload(); void commands.reload(); };
  const patch = (body: Record<string, unknown>, success?: string) => act("patch", async () => { const r = await guard((overrideReason) => api<{ session: TherapySession }>(`/sessions/${sessionId}`, { method: "PATCH", body: { ...body, ...(overrideReason ? { overrideReason } : {}) } })); setData(r); }, success);

  if (revoked) return <Shell user={user} tab="sessions"><div className="th-result"><h1>{tr("Access removed")}</h1><p>{tr("You no longer have access to this patient's data, so this session has ended. If the patient is wearing the headset, help them take it off.")}</p><Link className="th-button th-button--light" href="/therapist/patients">{tr("Back to patients")}</Link></div></Shell>;

  if (loading) return <Shell user={user} tab="sessions"><div className="th-narrow"><Loading /></div></Shell>;
  if (error || !s) return <Shell user={user} tab="sessions"><div className="th-narrow"><ErrorState error={error} onRetry={reload} /></div></Shell>;

  const checklist = s.checklist ?? { consent: false, healthScreening: false, stopSignal: false };
  const ready = checklist.consent && checklist.healthScreening && checklist.stopSignal && Boolean(s.scene);
  const editablePlan = s.status === "SCHEDULED";
  const unanswered = s.status === "IN_PROGRESS" ? unansweredChanges(s, commands.data?.commands ?? []).filter((c) => !dismissed.includes(c.id)) : [];

  return (
    <Shell user={user} tab="sessions" back="/therapist/schedule">
      <div className="th-wide">
        <Heading kicker={s.status === "IN_PROGRESS" ? tr("LIVE SESSION") : tr("SESSION")} title={`${s.patient?.name ?? tr("Patient")} · ${(s.scene && tr(s.scene.name)) ?? tr("No scene yet")}`}
          actions={<SessionStatusBadge status={s.status} />}>{formatDateTime(s.scheduledAt)} · {tr("{0} min{1}{2}", [s.plannedMinutes, s.startedAt ? tr(" · started {0}", [formatTime(s.startedAt)]) : "", s.durationMinutes != null ? tr(" · lasted {0} min", [s.durationMinutes]) : ""])}</Heading>
        {offline && createPortal(<div className="cl-offline"><Notice kind="error">{tr("Live updates are interrupted, so this page may be out of date. Reconnecting… Rely on what you see and hear from the patient.")}</Notice></div>, document.body)}
        {!offline && unanswered.length > 0 && createPortal(
          <div className="cl-offline" role="alert"><p className="cl-unanswered"><strong>{tr("The headset didn't confirm a change")}</strong>
            <button type="button" className="th-button th-button--light th-button--small" onClick={() => document.getElementById("unanswered")?.scrollIntoView({ block: "center" })}>{tr("Show")}</button></p></div>, document.body)}
        {message && <Notice kind={message.kind}>{message.text}</Notice>}
        {s.status !== "IN_PROGRESS" && s.patient && <SafetyFlags key={s.status} patientId={s.patient.id} />}
        {s.needsReview && <Notice kind="info">{tr("This session was started but never closed. Fill in the results and complete it: it will end at the time the headset was last seen.")}</Notice>}
        {s.status === "CANCELLED" && !s.endReason && <Notice kind="info">{tr("This session was cancelled{0}", [s.cancelReason ? `: ${s.cancelReason}` : "."])}</Notice>}
        {stopped && <StopNotice result={stopped.result} hadHeadset={stopped.hadHeadset} />}
        {s.endReason === "KILL_SWITCH" && <Notice kind="info">{tr("This session was ended with the emergency stop.")}</Notice>}
        {s.endReason === "CONSENT_WITHDRAWN" && <Notice kind="info">{tr("This session ended because the patient withdrew consent.")}</Notice>}
        {s.endReason === "ACCESS_ENDED" && <Notice kind="info">{tr("This session ended because your access to the patient ended.")}</Notice>}
        {(s.status === "IN_PROGRESS" || (s.status === "SCHEDULED" && vrStatus === "CONNECTED")) && (
          <div className="cl-stop-bar"><p>{tr("Ends the session at once and sends the headset to its calm state.")}</p><EmergencyStop sessionId={sessionId} onStopped={onStopped(Boolean(vr?.connectedAt))} /></div>
        )}

        {(s.status === "SCHEDULED" || s.status === "IN_PROGRESS") && (
          <div className="th-columns th-columns--even ei-row">
            <AssistantPanel sessionId={sessionId} hasScene={Boolean(s.scene)} sceneSlug={s.scene?.slug} live={s.status === "IN_PROGRESS" && vrStatus === "CONNECTED"} proposalSlot={setProposalSlot} onProposed={commands.reload} />
            <EirenePanel sessionId={sessionId} live={s.status === "IN_PROGRESS" && vrStatus === "CONNECTED" && Boolean(s.scene)} parameters={s.sceneParameters ?? []} config={{ ...defaultsOf(s.sceneParameters ?? []), ...(s.sceneConfig ?? {}) }}
              signal={`${events.data?.events.at(-1)?.id}${JSON.stringify(s.sceneConfig)}`} onSent={commands.reload} />
          </div>
        )}
        <div className="th-columns">
          <div className="th-stack-col">
            {s.status === "IN_PROGRESS" && <LiveAdjust session={s} connected={vrStatus === "CONNECTED"} commands={commands.data?.commands ?? []} unanswered={unanswered} proposalSlot={proposalSlot} onDismiss={(id) => setDismissed((d) => [...d, id])} onSent={commands.reload} />}
            {editablePlan && <ApprovedPlan session={s} onApplied={setData} />}
            {editablePlan
              ? <PlanEditor key={JSON.stringify([s.scene?.id, s.sceneConfig])} session={s} scenes={scenes.data?.scenes ?? []} busy={busy === "patch"} onSave={(body) => patch(body, tr("Plan saved."))} />
              : <PlanSummary session={s} />}

            {(s.status === "SCHEDULED" || s.status === "IN_PROGRESS") && (
              <section className="th-panel th-panel--auto" aria-labelledby="prep-title">
                <div className="th-panel-head"><h2 id="prep-title">{tr("Before you start")}</h2>{ready && <span className="th-tag is-ok">{tr("Ready")}</span>}</div>
                {([["consent", tr("Consent on file"), tr("Signed for VR exposure sessions")], ["healthScreening", tr("Health screening reviewed"), tr("Seizures, dizziness, motion sickness, claustrophobia, panic attacks, heart conditions")], ["stopSignal", tr("Stop signal agreed"), tr("The patient raises a hand or holds the menu button for one second to pause")]] as const).map(([key, title, hint]) => (
                  <label key={key} className="th-check-row">
                    <input type="checkbox" checked={checklist[key]} disabled={busy === "patch"} onChange={(e) => patch({ checklist: { ...checklist, [key]: e.target.checked } })} />
                    <span><strong>{title}</strong><small>{hint}</small></span>
                  </label>
                ))}
                <h3 className="th-subtitle">{tr("Anxiety right now (0–10)")}</h3>
                <AnxietyScale label={tr("Anxiety before the session")} value={s.anxietyBefore} disabled={busy === "patch"} onChange={(v) => patch({ anxietyBefore: v })} />
                <p className="th-fineprint">{tr("This is the baseline used in the session results. The patient can stop the session at any time.")}</p>
                {s.status === "SCHEDULED" && (
                  <button type="button" className="th-button th-button--primary" disabled={!ready || busy === "start"} onClick={() => act("start", async () => { setData(await guard((overrideReason) => api<{ session: TherapySession }>(`/sessions/${sessionId}/start`, { body: overrideReason ? { overrideReason } : {} }))); void events.reload(); })}>
                    {busy === "start" ? tr("Starting…") : tr("Start session")}
                  </button>
                )}
                {s.status === "SCHEDULED" && !ready && <p className="th-fineprint">{s.scene ? tr("Confirm all three items to start.") : tr("Choose a scene and confirm all three items to start.")}</p>}
              </section>
            )}

            {(s.status === "IN_PROGRESS" || s.status === "COMPLETED") && <ResultsForm session={s} busy={busy} onComplete={(body) => act("complete", async () => { setData(await api(`/sessions/${sessionId}/complete`, { body })); void events.reload(); }, tr("Session completed and results saved."))} onSave={(body) => patch(body, tr("Results saved."))} />}

            {s.status === "COMPLETED" && s.patient && (
              <section className="th-panel th-panel--auto">
                <h2>{tr("Patient feedback")}</h2>
                {s.feedback ? <><p><strong>{tr(FEEDBACK_PACE.find((f) => f.value === s.feedback!.pace)?.label ?? "")}</strong></p>{s.feedback.note && <p className="th-message-text" dir="auto">{s.feedback.note}</p>}</> : <p className="th-muted">{tr("The patient hasn't given feedback yet.")}</p>}
                <Link className="th-text-button" href={`/therapist/patients/${s.patient.id}/progress`}>{tr("Progress and next step")}{" "}<span className="arrow" aria-hidden="true">→</span></Link>
              </section>
            )}

            {s.status === "IN_PROGRESS" && <button type="button" className="th-text-button th-danger-link" onClick={() => setConfirm("consent")}>{tr("The patient withdrew consent")}</button>}
            {s.status === "SCHEDULED" && <button type="button" className="th-text-button th-danger-link" onClick={() => setConfirm("cancel")}>{tr("Cancel this session")}</button>}
          </div>

          <div className="th-stack-col">
            {s.status === "COMPLETED" && <ReportPanel sessionId={sessionId} patientName={s.patient?.name ?? ""} when={formatDateTime(s.scheduledAt)} />}

            <section className="th-panel th-panel--auto" aria-labelledby="vr-title" aria-live="polite">
              <div className="th-panel-head"><h2 id="vr-title">{tr("VR application")}</h2><VrBadge status={vrStatus} /></div>
              {s.status === "COMPLETED" || s.status === "CANCELLED" ? <p className="th-muted">{tr("The VR connection ended with the session.")}</p> : (
                <>
                  {vrStatus === "CONNECTED" && vr && <dl className="th-kv"><div><dt>{tr("Device")}</dt><dd>{vr.deviceName}</dd></div><div><dt>{tr("State")}</dt><dd>{vr.clientState ? tr(vr.clientState) : tr("Connected")}</dd></div><div><dt>{tr("Last heartbeat")}</dt><dd>{vr.lastSeenAt ? timeAgo(vr.lastSeenAt) : "—"}</dd></div></dl>}
                  {vrStatus === "WAITING" && (pairing
                    ? <div className="th-pairing"><span>{tr("Enter this code in the MindScene VR application")}</span><strong aria-label={pairing.code.split("").join(" ")}>{pairing.code}</strong><small>{tr("Expires at {0}. Single use.", [formatTime(pairing.expiresAt)])}</small></div>
                    : <p className="th-muted">{tr("A pairing code was created{0}. Create a new code if you no longer have it.", [vr?.pairingExpiresAt ? tr(" and is valid until {0}", [formatTime(vr.pairingExpiresAt)]) : ""])}</p>)}
                  {vrStatus === "NOT_CONNECTED" && <p className="th-muted">{tr("Create a pairing code and enter it in the MindScene VR application on the headset to link it to this session.")}</p>}
                  {vrStatus === "DISCONNECTED" && <p className="th-muted">{tr("The VR application stopped responding{0}. It reconnects on its own if it comes back, or create a new code.", [vr?.lastSeenAt ? tr(" (last seen {0})", [timeAgo(vr.lastSeenAt)]) : ""])}</p>}
                  <div className="th-actions">
                    {vrStatus !== "CONNECTED" && <button type="button" className="th-button th-button--light th-button--small" disabled={!s.scene || busy === "pair"} onClick={() => act("pair", async () => { const r = await guard((overrideReason) => api<{ pairingCode: string; expiresAt: string; session: TherapySession }>(`/sessions/${sessionId}/vr/pairing`, { body: overrideReason ? { overrideReason } : {} })); setPairing({ code: r.pairingCode, expiresAt: r.expiresAt }); setVrLive(null); setData({ session: r.session }); })}>{busy === "pair" ? tr("Creating…") : vrStatus === "WAITING" ? tr("New pairing code") : tr("Create pairing code")}</button>}
                    {(vrStatus === "CONNECTED" || vrStatus === "WAITING" || vrStatus === "DISCONNECTED") && <button type="button" className="th-button th-button--outline th-button--small" onClick={() => setConfirm("disconnect")}>{vrStatus === "CONNECTED" ? tr("Disconnect") : tr("Cancel pairing")}</button>}
                  </div>
                  {vr?.connectedAt && <button type="button" className="th-text-button th-danger-link" onClick={() => setConfirm("revoke")}>{tr("Headset lost or stolen")}</button>}
                  {!s.scene && <p className="th-fineprint">{tr("Choose a scene before connecting.")}</p>}
                  <p className="th-fineprint">{tr("On the headset, open the MindScene VR app and enter the code under “Connect to your therapist” on its main menu. The patient can pause or leave at any time in the headset; you can pause with “Pause the exposure” in the live settings.")}</p>
                </>
              )}
              <div className="th-live-view" aria-label={tr("Live view")}>
                <VrIcon /><span>{tr("Live view from the headset isn't available yet. It will appear here once VR streaming is integrated.")}</span>
              </div>
            </section>

            {(s.status === "IN_PROGRESS" || s.status === "COMPLETED") && s.scene?.slug && STAGE_NAMES_BY_SCENE[s.scene.slug] && <ExposureMonitor session={s} events={events.data?.events ?? []} />}

            {s.status === "COMPLETED" && <SessionReplay sessionId={sessionId} describe={eventText} />}

            <section className="th-panel th-panel--auto" aria-labelledby="activity-title">
              <h2 id="activity-title">{tr("Session activity")}</h2>
              {events.data?.purgedAt && <p className="th-fineprint">{tr("Detailed headset data was deleted on {0} under the retention policy. The results and the report remain.", [formatDate(events.data.purgedAt)])}</p>}
              {events.data?.events.length === 0 && !events.data.purgedAt && <p className="th-empty">{tr("Nothing recorded yet.")}</p>}
              <ol className="th-events">
                {events.data?.events.slice().reverse().map((e) => (
                  <li key={e.id}><span className={`th-event-source is-${e.source.toLowerCase()}`}>{e.source === "VR_CLIENT" ? "VR" : e.source === "THERAPIST" ? tr("You") : tr("System")}</span>
                    <span>{eventText(e)}</span>
                    <time dateTime={e.createdAt}>{formatTime(e.createdAt)}</time></li>
                ))}
              </ol>
            </section>
          </div>
        </div>
      </div>
      {dialog}
      {confirm === "cancel" && (
        <ConfirmDialog title={tr("Cancel this session?")} confirmLabel={tr("Yes, cancel session")} busy={busy === "cancel"} onCancel={() => setConfirm(null)}
          onConfirm={() => act("cancel", async () => { setData(await api(`/sessions/${sessionId}/cancel`, { body: {} })); setConfirm(null); })}>{tr("The patient will be notified. This can't be undone; you can schedule a new session instead.")}</ConfirmDialog>
      )}
      {confirm === "revoke" && <RevokeHeadset sessionId={sessionId} onCancel={() => setConfirm(null)} onRevoked={() => { setConfirm(null); setPairing(null); setVrLive(null); setMessage({ kind: "success", text: tr("The headset is blocked. Pair another one with a new code.") }); void reload(); void events.reload(); }} />}
      {confirm === "consent" && <WithdrawConsent sessionId={sessionId} by="THERAPIST" onCancel={() => setConfirm(null)} onDone={onStopped(Boolean(vr?.connectedAt))} />}
      {confirm === "disconnect" && (
        <ConfirmDialog title={tr("Disconnect the VR application?")} confirmLabel={tr("Disconnect")} busy={busy === "disconnect"} onCancel={() => setConfirm(null)}
          onConfirm={() => act("disconnect", async () => { const r = await api<{ session: TherapySession }>(`/sessions/${sessionId}/vr`, { method: "DELETE" }); setData(r); setVrLive(null); setPairing(null); setConfirm(null); })}>{tr("The headset will lose its link to this session. You can pair it again with a new code.")}</ConfirmDialog>
      )}
    </Shell>
  );
}

function PlanEditor({ session, scenes, busy, onSave }: { session: TherapySession; scenes: Scene[]; busy: boolean; onSave: (body: Record<string, unknown>) => void }) {
  const [sceneId, setSceneId] = useState(session.scene?.id ?? "");
  const [config, setConfig] = useState<SceneConfig>(session.sceneConfig ?? {});
  const [when, setWhen] = useState(toLocalInput(new Date(session.scheduledAt)));
  const [minutes, setMinutes] = useState(session.plannedMinutes); const [goal, setGoal] = useState(session.goal ?? "");
  const scene = scenes.find((x) => x.id === sceneId);
  const parameters = scene?.parameters ?? session.sceneParameters ?? [];
  function changeScene(id: string) { setSceneId(id); const next = scenes.find((x) => x.id === id); setConfig(id === session.scene?.id ? session.sceneConfig ?? {} : next ? defaultsOf(next.parameters) : {}); }
  function save(event: FormEvent) {
    event.preventDefault();
    const date = new Date(when);
    onSave({ scheduledAt: date.toISOString(), plannedMinutes: minutes, goal: goal.trim() || null, sceneId: sceneId || null, ...(sceneId ? { sceneConfig: config } : {}) });
  }
  return (
    <form className="th-panel th-panel--auto" onSubmit={save} aria-labelledby="plan-title">
      <h2 id="plan-title">{tr("Plan and scene")}</h2>
      <div className="th-form-grid">
        <label className="th-field"><span>{tr("Date and time")}</span><input type="datetime-local" value={when} onChange={(e) => setWhen(e.target.value)} /></label>
        <label className="th-field"><span>{tr("Planned length")}</span><select className="th-select" value={minutes} onChange={(e) => setMinutes(Number(e.target.value))}>{[10, 15, 20, 30, 45, 60].map((m) => <option key={m} value={m}>{tr("{0} min", [m])}</option>)}</select></label>
      </div>
      <label className="th-field"><span>{tr("Goal for today (private)")}</span><textarea className="th-textarea" rows={2} maxLength={500} value={goal} onChange={(e) => setGoal(e.target.value)} /></label>
      <label className="th-field"><span>{tr("Scene")}</span>
        <select className="th-select" value={sceneId} onChange={(e) => changeScene(e.target.value)}><option value="">{tr("No scene yet")}</option>{scenes.filter((x) => x.headsetAvailable || x.id === session.scene?.id).map((x) => <option key={x.id} value={x.id}>{tr(x.name)}</option>)}</select>
      </label>
      {sceneId && parameters.length > 0 && <SceneConfigEditor key={sceneId} slug={scene?.slug ?? session.scene?.slug} parameters={parameters} value={{ ...defaultsOf(parameters), ...config }} onChange={setConfig} />}
      <button className="th-button th-button--light" disabled={busy}>{busy ? tr("Saving…") : tr("Save plan")}</button>
    </form>
  );
}

function PlanSummary({ session }: { session: TherapySession }) {
  const parameters = session.sceneParameters ?? [];
  return (
    <section className="th-panel th-panel--auto" aria-labelledby="plan-title">
      <h2 id="plan-title">{tr("Plan and scene")}</h2>
      {session.goal && <p><strong>{tr("Goal:")}</strong> {session.goal}</p>}
      {parameters.length > 0 && session.sceneConfig && (
        <dl className="th-kv">{parameters.map((p) => <div key={p.key}><dt>{tr(p.label)}</dt><dd>{formatValue(p, session.sceneConfig![p.key] ?? p.default)}</dd></div>)}</dl>
      )}
      {session.status === "IN_PROGRESS" && <p className="th-fineprint">{tr("Settings are locked during the session. Use “Adjust the scene” to send changes to the VR application.")}</p>}
    </section>
  );
}

/** Scenes where a real-water behavioural test is a natural follow-up. */
const WATER_SCENES = new Set(["aquaphobia-poolside", "aquaphobia-sea", "thalassophobia-deep-sea"]);

/**
 * Live exposure view (water and shark scenes) built only from what the headset reported.
 * Nothing here is estimated: missing data is shown as missing.
 */
function ExposureMonitor({ session, events }: { session: TherapySession; events: SessionEvent[] }) {
  const STAGE_NAMES = STAGE_NAMES_BY_SCENE[session.scene?.slug ?? ""] ?? {};
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => { if (session.status !== "IN_PROGRESS") return; const t = window.setInterval(() => setNow(Date.now()), 5000); return () => window.clearInterval(t); }, [session.status]);
  const vrEvents = events.filter((e) => e.source === "VR_CLIENT");
  const at = (e: SessionEvent) => new Date(typeof e.payload?.occurredAt === "string" ? e.payload.occurredAt : e.createdAt).getTime();
  const suds = vrEvents.filter((e) => e.type === "vr.suds.reported" && typeof e.payload?.suds === "number").map((e) => ({ value: Number(e.payload!.suds), at: at(e), stage: typeof e.payload?.stage === "number" ? Number(e.payload.stage) : null }));
  const stageEvents = vrEvents.filter((e) => e.type === "vr.stage.changed" && typeof e.payload?.to === "number");
  const lastStage = stageEvents[stageEvents.length - 1];
  const configStage = typeof session.sceneConfig?.exposureStage === "number" ? Number(session.sceneConfig.exposureStage) : null;
  const stage = lastStage ? Number(lastStage.payload!.to) : configStage;
  // The clock ticks every 5 s, so an event can be newer than it: times never run backwards.
  const end = session.endedAt ? new Date(session.endedAt).getTime() : Math.max(now, ...vrEvents.map(at));
  const stageSince = lastStage ? at(lastStage) : session.startedAt ? new Date(session.startedAt).getTime() : null;
  const summaries = vrEvents.filter((e) => e.type === "vr.stage.summary");
  const sickness = vrEvents.filter((e) => e.type === "vr.cybersickness.reported").pop();

  // Active exposure: running time minus paused time, from the headset's own state events.
  let active = 0; let runningSince: number | null = null;
  for (const e of vrEvents) {
    if (e.type === "vr.scene.started" || e.type === "vr.scene.resumed") runningSince ??= at(e);
    if ((e.type === "vr.scene.paused" || e.type === "vr.scene.stopped" || e.type === "vr.patient.stop_requested") && runningSince != null) { active += at(e) - runningSince; runningSince = null; }
  }
  if (runningSince != null) active += Math.max(0, end - runningSince);
  const activeMin = active / 60000;

  const stageSuds = stage != null ? suds.filter((x) => x.stage === stage) : [];
  const peakInStage = stageSuds.length ? Math.max(...stageSuds.map((x) => x.value)) : null;
  const latest = suds[suds.length - 1] ?? null;
  const habituating = peakInStage != null && latest != null && stageSuds.length >= 2 && latest.stage === stage && latest.value <= peakInStage * 0.5;
  const max = 100;

  return (
    <section className="th-panel th-panel--auto" aria-labelledby="exposure-title" aria-live="polite">
      <div className="th-panel-head"><h2 id="exposure-title">{tr("Exposure")}</h2>{stage != null && <span className="th-tag">{tr("Stage {0}", [stage])}</span>}</div>
      <dl className="th-kv">
        <div><dt>{tr("Current stage")}</dt><dd>{stage != null ? `${stage}. ${tr(STAGE_NAMES[stage] ?? "")}` : tr("Not reported yet")}</dd></div>
        <div><dt>{tr("Time in this stage")}</dt><dd>{stageSince != null && stage != null ? formatSeconds(Math.max(0, end - stageSince) / 1000) : "—"}</dd></div>
        <div><dt>{tr("Latest distress (SUDS)")}</dt><dd>{latest ? `${latest.value} / 100 · ${timeAgo(new Date(latest.at).toISOString())}` : tr("Not rated yet")}</dd></div>
        <div><dt>{tr("Peak in this stage")}</dt><dd>{peakInStage != null ? `${peakInStage} / 100` : "—"}</dd></div>
        <div><dt>{tr("Active exposure")}</dt><dd>{formatSeconds(active / 1000)} <small className="th-muted">{tr("(guide: 10–20 min{0})", [activeMin > 20 ? tr(", now over 20") : activeMin >= 10 ? tr(", in range") : ""])}</small></dd></div>
        <div><dt>{tr("Cybersickness")}</dt><dd>{sickness?.payload?.level ? tr(String(sickness.payload.level)) : tr("No report yet")}</dd></div>
        <div><dt>{tr("Heart rate")}</dt><dd>{tr("Unavailable (no sensor connected)")}</dd></div>
      </dl>
      {suds.length > 0 && (
        <div className="th-suds-chart" role="img" aria-label={tr("Distress ratings over the session: {0}", [suds.map((x) => x.value).join(", ")])}>
          <svg viewBox={`0 0 ${Math.max(suds.length - 1, 1) * 24 + 8} 64`} preserveAspectRatio="none" width="100%" height="64">
            <line x1="0" x2="100%" y1={60 - 30 / max * 56} y2={60 - 30 / max * 56} stroke="currentColor" strokeOpacity="0.25" strokeDasharray="3 3" />
            <polyline fill="none" stroke="currentColor" strokeWidth="2" points={suds.map((x, i) => `${4 + i * 24},${60 - x.value / max * 56}`).join(" ")} />
            {suds.map((x, i) => <circle key={i} cx={4 + i * 24} cy={60 - x.value / max * 56} r="3" fill="currentColor"><title>{`${x.value} / 100${x.stage != null ? tr(", stage {0}", [x.stage]) : ""}`}</title></circle>)}
          </svg>
        </div>
      )}
      {habituating && <Notice kind="info">{tr("Distress in this stage has dropped to half its peak or less. This may be habituation; you decide whether to stay or move on.")}</Notice>}
      {sickness?.payload?.level === "strong" && <Notice kind="error">{tr("The patient reported strong discomfort (dizziness or nausea). Consider pausing or ending the session.")}</Notice>}
      {summaries.length > 0 && (
        <>
          <h3 className="th-subtitle">{tr("Stages so far")}</h3>
          <ol className="th-events">
            {summaries.map((e) => <li key={e.id}><span className="th-event-source is-vr_client">{String(e.payload?.stage ?? "?")}</span><span>{tr(STAGE_NAMES[Number(e.payload?.stage)] ?? "Stage")} · {formatSeconds(Number(e.payload?.seconds ?? 0))}{typeof e.payload?.sudsFirst === "number" ? ` · ${tr("SUDS {0} (peak {1})", [fromTo(Number(e.payload.sudsFirst), String(e.payload.sudsLast ?? "?")), String(e.payload.sudsPeak ?? "?")])}` : ""}</span><time dateTime={e.createdAt}>{formatTime(e.createdAt)}</time></li>)}
          </ol>
        </>
      )}
      <p className="th-fineprint">{tr("Moving on once distress falls below 30 / 100 is a common rule of thumb but is untested for these VR scenes; the decision stays yours. This module is evidence-informed, not evidence-based. Follow a session with real-life practice when the patient is ready.")}</p>
    </section>
  );
}

function ResultsForm({ session, busy, onComplete, onSave }: { session: TherapySession; busy: string; onComplete: (body: Record<string, unknown>) => void; onSave: (body: Record<string, unknown>) => void }) {
  const [peak, setPeak] = useState<number | null>(session.anxietyPeak ?? null);
  const [after, setAfter] = useState<number | null>(session.anxietyAfter ?? null);
  const [notes, setNotes] = useState(session.notes ?? ""); const [nextStep, setNextStep] = useState(session.nextStep ?? "");
  const [share, setShare] = useState(session.summaryShared ?? false);
  const completed = session.status === "COMPLETED";
  const [realWater, setRealWater] = useState(session.realWaterTest ?? "");
  const [observation, setObservation] = useState(session.observation ?? null);
  const aquatic = WATER_SCENES.has(session.scene?.slug ?? "");
  const body = { anxietyPeak: peak, anxietyAfter: after, notes: notes.trim() || null, nextStep: nextStep || null, observation, summaryShared: share, ...(aquatic ? { realWaterTest: realWater.trim() || null } : {}) };
  const change = session.anxietyBefore != null && after != null ? after - session.anxietyBefore : null;
  return (
    <form className="th-panel th-panel--auto" onSubmit={(e) => { e.preventDefault(); if (completed) onSave(body); else onComplete(body); }} aria-labelledby="results-title">
      <div className="th-panel-head"><h2 id="results-title">{completed ? tr("Session results") : tr("Finish the session")}</h2>{change != null && <span className="th-tag">{tr("Anxiety {0}{1}", [change > 0 ? "+" : "", change])}</span>}</div>
      <p className="th-muted">{tr("Anxiety before:")}{" "}<strong>{session.anxietyBefore ?? tr("not recorded")}</strong>{session.anxietyBefore != null ? " / 10" : ""}</p>
      <h3 className="th-subtitle">{tr("Peak anxiety (0–10)")}</h3>
      <AnxietyScale label={tr("Peak anxiety")} value={peak} onChange={setPeak} />
      <h3 className="th-subtitle">{tr("Anxiety at the end (0–10)")}</h3>
      <AnxietyScale label={tr("Anxiety after the session")} value={after} onChange={setAfter} />
      <h3 className="th-subtitle">{tr("How the patient managed, in your view")}</h3>
      <div className="th-segmented" role="radiogroup" aria-label={tr("How the patient managed, in your view")}>{OBSERVATIONS.map((o) => <button key={o.value} type="button" role="radio" aria-checked={observation === o.value} className={observation === o.value ? "is-active" : ""} onClick={() => setObservation(observation === o.value ? null : o.value)}>{tr(o.label)}</button>)}</div>
      <p className="th-fineprint">{tr("Used, with the headset results, to suggest the next step. Your notes below are not.")}</p>
      <label className="th-field"><span>{tr("Session notes (private)")}</span><textarea className="th-textarea" rows={4} maxLength={5000} value={notes} onChange={(e) => setNotes(e.target.value)} placeholder={tr("Write what you observed…")} /></label>
      {aquatic && <label className="th-field"><span>{tr("Real-water behavioural test (private, optional)")}</span><textarea className="th-textarea" rows={3} maxLength={2000} value={realWater} onChange={(e) => setRealWater(e.target.value)} placeholder={tr("If you did one: how close to real water the patient went, how long they stayed, distress 0–100…")} /></label>}
      <label className="th-field"><span>{tr("Plan for next session")}</span><select className="th-select" value={nextStep} onChange={(e) => setNextStep(e.target.value)}><option value="">{tr("Not decided")}</option>{NEXT_STEPS.map((n) => <option key={n.value} value={n.value}>{tr(n.label)}</option>)}</select></label>
      <label className="th-check-row"><input type="checkbox" checked={share} onChange={(e) => setShare(e.target.checked)} /><span><strong>{tr("Share summary with patient")}</strong><small>{tr("Scene, duration and anxiety change. Your notes stay private.")}</small></span></label>
      <button className="th-button th-button--primary" disabled={busy === "complete" || busy === "patch"}>{completed ? (busy === "patch" ? tr("Saving…") : tr("Save results")) : busy === "complete" ? tr("Completing…") : tr("Complete session")}</button>
    </form>
  );
}

/** Changes the headset never answered, until a newer change of the same setting was sent or the scene turned out to have the value already (newest first). */
const unansweredChanges = (session: TherapySession, commands: Command[]) => {
  const current = { ...defaultsOf(session.sceneParameters ?? []), ...(session.sceneConfig ?? {}) };
  return commands.filter((c, i) => c.status === "UNCONFIRMED" && c.changes.some((x) => current[x.parameter] !== x.value)
    && !commands.slice(0, i).some((n) => n.changes.some((x) => c.changes.some((y) => y.parameter === x.parameter))));
};

function LiveAdjust({ session, connected, commands, unanswered, proposalSlot, onDismiss, onSent }: { session: TherapySession; connected: boolean; proposalSlot: HTMLElement | null; commands: Command[]; unanswered: Command[]; onDismiss: (id: string) => void; onSent: () => Promise<unknown> }) {
  const parameters = session.sceneParameters ?? [];
  const current = { ...defaultsOf(parameters), ...(session.sceneConfig ?? {}) };
  // Changes already sent but not answered yet count as done, so the same change can't be sent twice (list is newest first).
  const sent = Object.fromEntries(commands.filter((c) => c.status === "APPROVED" || c.status === "DELIVERED").reverse().flatMap((c) => c.changes.map((x) => [x.parameter, x.value])));
  const base = { ...current, ...sent } as SceneConfig;
  const [edits, setEdits] = useState<SceneConfig>({}); // what the therapist changed here and hasn't sent
  const draft = { ...base, ...edits };
  const editsOf = (config: SceneConfig) => Object.fromEntries(Object.entries(config).filter(([k, v]) => base[k] !== v)) as SceneConfig;
  const [busy, setBusy] = useState(false); const [error, setError] = useState("");
  const [changing, setChanging] = useState<string | null>(null); // the assistant's proposal being adjusted
  const { guard, dialog } = useStageGate();
  // When the headset reports a new value (for example after the patient's exit), an unsent edit of that setting is dropped. Others stay.
  const configKey = JSON.stringify(session.sceneConfig);
  const running = useRef(current);
  useEffect(() => {
    const before = running.current; running.current = current;
    setEdits((e) => Object.fromEntries(Object.entries(e).filter(([k]) => before[k] === current[k])));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [configKey]);
  const changes = editsOf(draft);
  const count = Object.keys(changes).length;
  async function send() {
    // When the proposal has expired meanwhile, what the therapist filled in is an ordinary change by hand.
    await decide(proposals.some((p) => p.id === changing) ? `/${changing}/modify` : "", { changes });
  }
  // One key per press. When the answer got lost and the same change is sent again, the server recognises it.
  const attempt = useRef<{ changes: string; key: string } | null>(null);
  async function decide(path: string, body: Record<string, unknown> = {}) {
    setBusy(true); setError("");
    const wanted = JSON.stringify(body.changes);
    if (attempt.current?.changes !== wanted) attempt.current = { changes: wanted, key: crypto.randomUUID?.() ?? "" };
    const once = !path && attempt.current.key ? { idempotencyKey: attempt.current.key } : {};
    try { await guard((overrideReason) => api(`/sessions/${session.id}/commands${path}`, { body: { ...body, ...once, ...(overrideReason ? { overrideReason } : {}) } })); attempt.current = null; await onSent(); if (path ? path.endsWith("/modify") : body.changes === changes) { setChanging(null); setEdits({}); } }
    catch (err) { if (!(err instanceof ApiError && err.status === 0)) attempt.current = null; if (!(err instanceof OverrideCancelled)) setError(errorMessage(err)); } finally { setBusy(false); }
  }
  const proposals = commands.filter((c) => c.status === "PROPOSED");
  const label = (p: string) => tr(parameters.find((x) => x.key === p)?.label ?? p);
  const fmt = (p: string, v: unknown) => { const def = parameters.find((x) => x.key === p); return def ? formatValue(def, v) : String(v); };
  const STATUS: Record<string, string> = { PROPOSED: tr("Waiting for your approval"), APPROVED: tr("Waiting for headset"), DELIVERED: tr("Delivered"), APPLIED: tr("Applied"), REJECTED: tr("Rejected"), EXPIRED: tr("Expired"), UNCONFIRMED: tr("No answer from the headset") };
  // A new look of a thing can't be judged beforehand. Only "as it was" and an empty pool aren't marked.
  const mayRaise = (x: { parameter: string; value: unknown }) => { const def = parameters.find((p) => p.key === x.parameter); return Boolean(def?.object) && x.value !== def!.default && x.parameter !== "water.visible"; };
  // The assistant's last change, while the scene is still as it left it.
  const waiting = commands.some((c) => ["PROPOSED", "APPROVED", "DELIVERED"].includes(c.status));
  const last = commands.find((c) => c.status === "APPLIED" && c.origin === "AI_ASSISTANT");
  const undoable = last && !waiting && last.changes.every((x) => current[x.parameter] === x.value && x.previous != null) ? last : null;
  const changedThings = parameters.filter((p) => p.object && current[p.key] !== p.default && !(p.key.endsWith(".place") && current[p.key.replace(".place", ".count")] === 0));
  const undoCard = (undoable || changedThings.length > 0) && (
    <div className="cl-gate-note" role="group" aria-label={tr("Changed in the scene")}>
      {changedThings.length > 0 && <><strong>{tr("Changed in the scene")}</strong><ul className="cl-plain">{changedThings.map((p) => <li key={p.key}>{tr(p.label)}: {formatValue(p, current[p.key])}</li>)}</ul></>}
      {undoable && <p>{tr("Last change:")}{" "}{undoable.changes.map((x) => `${label(x.parameter)}: ${fromTo(fmt(x.parameter, x.previous), fmt(x.parameter, x.value))}`).join(", ")}</p>}
      <div className="th-actions">
        {undoable && <button type="button" className="th-button th-button--outline th-button--small" disabled={!connected || busy} onClick={() => decide("", { changes: Object.fromEntries(undoable.changes.map((x) => [x.parameter, x.previous])) })}>{tr("Undo")}</button>}
        {changedThings.length > 0 && <button type="button" className="th-text-button" disabled={!connected || busy || waiting} onClick={() => decide("", { changes: Object.fromEntries(changedThings.map((p) => [p.key, p.default])) })}>{tr("Put everything back")}</button>}
      </div>
      {proposalSlot && proposals.length === 0 && <Notice kind="error">{error}</Notice>}
    </div>
  );
  const proposalCards = proposals.map((c) => (
    <div key={c.id} className="cl-gate-note" role="group" aria-label={tr("Change proposed by the assistant")}>
      <strong>{tr("Change proposed by the assistant")}</strong>{c.instruction && <p dir="auto">{c.instruction}</p>}
      <ul className="cl-plain">{c.changes.map((x) => <li key={x.parameter}>{label(x.parameter)}: {fromTo(fmt(x.parameter, x.previous), fmt(x.parameter, x.value))}{x.harder && <>{" "}<strong className="cl-raise">{tr("Raises exposure")}</strong></>}{!x.harder && mayRaise(x) && <>{" "}<strong className="cl-raise">{tr("May raise exposure")}</strong></>}</li>)}</ul>
      <div className="th-actions">
        <ApproveInTime key={c.id} seconds={c.expiresInSeconds ?? 0} disabled={!connected || busy} onApprove={() => decide(`/${c.id}/approve`)} />
        <button type="button" className="th-button th-button--outline th-button--small" disabled={!connected || busy} onClick={() => { setEdits(Object.fromEntries(c.changes.map((x) => [x.parameter, x.value as number]))); setChanging(c.id); document.getElementById("adjust-title")?.scrollIntoView({ block: "start" }); }}>{tr("Change it")}</button>
        <button type="button" className="th-button th-button--danger th-button--small" disabled={busy} onClick={() => decide(`/${c.id}/reject`)}>{tr("Reject")}</button>
      </div>
      {/* The panel's own message can be far away from the chat. */}
      {proposalSlot && <Notice kind="error">{error}</Notice>}
    </div>
  ));
  return (
    <section className="th-panel th-panel--auto" aria-labelledby="adjust-title">
      <div className="th-panel-head"><h2 id="adjust-title">{tr("Adjust the scene")}</h2>{!connected && <span className="th-tag">{tr("Needs VR connection")}</span>}</div>
      {!connected && <p className="th-muted">{tr("Changes can be sent only while the VR application is connected to this session.")}</p>}
      {/* Decided where the question was asked: in the assistant's chat. Everything around a decision stays here. */}
      {proposalSlot ? createPortal(<>{proposalCards}{undoCard}</>, proposalSlot) : <>{proposalCards}{undoCard}</>}
      {/* The headset never answered, so nobody knows whether the scene changed. */}
      {unanswered.length > 0 && (
        <div className="cl-gate-note" id="unanswered">
          <strong>{tr("The headset didn't confirm a change")}</strong>
          <p>{tr("It may not have been applied. Check the scene and ask the patient, then send it again if it is still needed.")}</p>
          {unanswered.map((c) => (
            <div key={c.id} className="th-actions"><span>{c.changes.map((x) => `${label(x.parameter)}: ${fmt(x.parameter, x.value)}`).join(", ")}</span>
              <button type="button" className="th-button th-button--outline th-button--small" disabled={!connected || busy} onClick={() => decide("", { changes: Object.fromEntries(c.changes.map((x) => [x.parameter, x.value])) })}>{tr("Send again")}</button>
              <button type="button" className="th-text-button" onClick={() => onDismiss(c.id)}>{tr("Dismiss")}</button></div>
          ))}
        </div>
      )}
      {changing && <Notice kind="info">{tr("The proposal is filled in below. Adjust it, then send it.")}</Notice>}
      <SceneConfigEditor live slug={session.scene?.slug} changed={Object.keys(changes)} parameters={parameters} value={draft} onChange={(next) => setEdits(editsOf(next))} disabled={!connected || busy} />
      {count > 0 && <div className="cl-gate-note"><strong>{tr("You are about to change")}</strong><ul className="cl-plain">{Object.entries(changes).map(([k, v]) => <li key={k}>{label(k)}: {fromTo(fmt(k, base[k]), fmt(k, v))}</li>)}</ul>
        <button type="button" className="th-text-button" onClick={() => { setEdits({}); setChanging(null); }}>{tr("Undo these")}</button></div>}
      <Notice kind="error">{error}</Notice>
      <button type="button" className="th-button th-button--primary" disabled={!connected || busy || count === 0} onClick={send}>{busy ? tr("Sending…") : count ? tr("Send changes to the headset ({0})", [count]) : tr("Send changes to the headset")}</button>
      {commands.length > 0 && (
        <ul className="th-command-list">{commands.slice(0, 6).map((c) => (
          <li key={c.id}><span>{c.changes.map((x) => `${label(x.parameter)}: ${fromTo(fmt(x.parameter, x.previous), fmt(x.parameter, x.value))}`).join(", ")}</span>
            <span className={`th-command-status is-${c.status.toLowerCase()}`}>{c.status === "FAILED" ? `${tr("Failed")}${c.failureReason ? `: ${c.failureReason}` : ""}` : STATUS[c.status] ?? c.status}</span></li>
        ))}</ul>
      )}
      {dialog}
    </section>
  );
}

/** A proposal counts for the moment it was made. The server decides; this shows how long is left and stops a click that comes too late. */
function ApproveInTime({ seconds, disabled, onApprove }: { seconds: number; disabled: boolean; onApprove: () => void }) {
  const [end] = useState(() => performance.now() + seconds * 1000);
  const [left, setLeft] = useState(seconds);
  useEffect(() => { const t = window.setInterval(() => setLeft(Math.max(0, Math.ceil((end - performance.now()) / 1000))), 500); return () => window.clearInterval(t); }, [end]);
  return (<>
    <button type="button" className="th-button th-button--primary th-button--small" disabled={disabled || left === 0} onClick={onApprove}>{tr("Approve and send")}</button>
    <span className="th-muted">{left ? tr("Valid for {0} more seconds", [left]) : tr("This suggestion has expired")}</span>
  </>);
}

function AssistantPanel({ sessionId, hasScene, sceneSlug, live, proposalSlot, onProposed }: { proposalSlot: (element: HTMLElement | null) => void; sessionId: string; hasScene: boolean; sceneSlug?: string; live: boolean; onProposed: () => Promise<unknown> }) {
  const status = useApi<{ configured: boolean; provider: string | null }>("/assistant/status");
  const [text, setText] = useState(""); const [busy, setBusy] = useState(false);
  const [messages, setMessages] = useState<{ from: "you" | "system"; text: string; examples?: boolean }[]>([]);
  const showExamples = !busy && (messages.length === 0 || messages.at(-1)!.examples === true);
  const configured = status.data?.configured ?? false;
  const ready = configured && live && hasScene;
  async function send(event: FormEvent) {
    event.preventDefault();
    const instruction = text.trim(); if (instruction.length < 3 || !ready) return;
    setMessages((m) => [...m, { from: "you", text: instruction }]); setText(""); setBusy(true);
    try {
      const r = await api<{ result: { kind: string; message?: string } }>(`/sessions/${sessionId}/assistant`, { body: { instruction } });
      setMessages((m) => [...m, { from: "system", text: r.result.kind === "proposal" ? tr("There is a suggestion. Check it and decide below.")
        // A question comes from the model, already in the language of the instruction. Refusals are fixed texts.
        : r.result.kind === "clarification" ? r.result.message ?? "" : trServer(r.result.message ?? ""), examples: r.result.kind !== "proposal" }]);
      if (r.result.kind === "proposal") await onProposed();
    } catch (err) {
      setMessages((m) => [...m, { from: "system", text: errorMessage(err) }]);
    } finally { setBusy(false); }
  }
  return (
    <section className="th-panel th-panel--auto th-assistant" aria-labelledby="assistant-title">
      <div className="th-panel-head"><h2 id="assistant-title">{tr("✦ AI scene assistant")}</h2><span className="th-tag">{configured ? tr("You approve every change") : tr("Coming soon")}</span></div>
      {!configured && <p className="th-muted">{tr("The AI assistant isn't connected yet. When it is, it will turn your instructions into scene changes that you review and approve before anything reaches the headset. Until then, no AI responses are shown and nothing is sent.")}</p>}
      {configured && !live && <p className="th-muted">{tr("The assistant works during a session in progress, while the headset is connected.")}</p>}
      {configured && <p className="th-fineprint">{tr("Don't write the patient's name or anything else that identifies them. The assistant can be wrong: check every suggestion.")}</p>}
      <div className="th-chat" aria-live="polite">
        {messages.map((m, i) => <p key={i} className={`th-chat-msg is-${m.from}`}>{m.from === "system" && <strong>{tr("MindScene:")}{" "}</strong>}<span dir="auto">{m.text}</span></p>)}
        {showExamples && <p className="th-fineprint">{tr("Examples of instructions it will understand:")}</p>}
        {showExamples && <div className="th-chip-row">{(EXAMPLES[sceneSlug ?? ""] ?? []).map((e) => <button key={e} type="button" className="th-chip" onClick={() => setText(tr(e))}>{tr(e)}</button>)}</div>}
        {busy && <p className="th-fineprint">{tr("The assistant is working on it. You can keep using the controls.")}</p>}
      </div>
      <div ref={proposalSlot} />
      <form className="th-chat-form" onSubmit={send}>
        <label className="th-sr" htmlFor="assistant-input">{tr("Instruction for the AI scene assistant")}</label>
        <input id="assistant-input" value={text} maxLength={500} onChange={(e) => setText(e.target.value)} placeholder={hasScene ? tr("Ask the assistant to change the scene…") : tr("Choose a scene first")} disabled={busy || !ready} />
        <button className="th-button th-button--primary th-button--small" disabled={busy || !ready || text.trim().length < 3}>{busy ? "…" : tr("Send")}</button>
      </form>
    </section>
  );
}

/* ================================================================== router */

export default function Therapist() {
  const location = usePath();
  const [path = "", query = ""] = location.split("?");
  const search = new URLSearchParams(query);
  const route = path.replace(/\/+$/, "");
  useEffect(() => { window.scrollTo(0, 0); }, [route]);
  return (
    <RequireRole role="THERAPIST">
      {(user) => {
        if (route === "/therapist") return <Workspace user={user} />;
        if (route === "/therapist/verification") return <VerificationPage user={user} />;
        if (route === "/therapist/schedule") return <Schedule user={user} search={search} />;
        if (route === "/therapist/notifications") return <NotificationsPage user={user} />;
        if (route === "/therapist/profile") return <EditProfile user={user} />;
        if (route === "/therapist/settings") return <Settings user={user} />;
        if (route === "/therapist/scenes" || route === "/therapist/vr") return <SceneLibrary user={user} />;
        if (route === "/therapist/approvals") return <ApprovalsPage user={user} />;
        if (route === "/therapist/patients") return <Patients user={user} search={search} />;
        if (route === "/therapist/sessions/new") return <NewSession user={user} search={search} />;
        let m = route.match(/^\/therapist\/patients\/requests\/([\w-]{36})$/);
        if (m) return <RequestStatus key={m[1]} user={user} linkId={m[1]!} />;
        m = route.match(/^\/therapist\/patients\/([\w-]{36})\/progress$/);
        if (m) return <ProgressPage key={m[1]} user={user} patientId={m[1]!} search={search} />;
        m = route.match(/^\/therapist\/patients\/([\w-]{36})$/);
        if (m) return <PatientPage key={m[1]} user={user} patientId={m[1]!} />;
        m = route.match(/^\/therapist\/sessions\/([\w-]{36})$/);
        if (m) return <SessionPage key={m[1]} user={user} sessionId={m[1]!} />;
        return <Shell user={user} tab="none"><div className="th-result"><h1>{tr("Page not found")}</h1><p>{tr("This page doesn't exist.")}</p><Link className="th-button th-button--light" href="/therapist">{tr("Back to dashboard")}</Link></div></Shell>;
      }}
    </RequireRole>
  );
}
