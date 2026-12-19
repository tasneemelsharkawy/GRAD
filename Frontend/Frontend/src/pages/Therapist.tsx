import { useEffect, useMemo, useRef, useState } from "react";
import type { ChangeEvent, FormEvent, ReactNode } from "react";
import { Link, navigate, usePath } from "../lib/router";
import { API_BASE, api, errorMessage, formatDate, formatDateTime, formatTime, timeAgo, useApi } from "../lib/api";
import type { Scene, SceneConfig, SessionUser, TherapySession, VrStatus } from "../lib/api";
import { useAuth } from "../lib/auth";
import {
  ChangePasswordForm, Chip, ConfirmDialog, Empty, ErrorState, Heading, Loading, Notice, NotificationsPage, RequireRole,
  SessionStatusBadge, Shell, VrBadge, useSignOut,
} from "../components/AppShell";
import { SceneArt, SceneConfigEditor, defaultsOf, formatValue } from "../components/Scenes";
import { BellIcon, CheckIcon, ChevronRightIcon, ClockIcon, CloseIcon, GlobeIcon, HelpIcon, PersonIcon, SearchIcon, ShieldIcon, SignOutIcon, VrIcon } from "../components/TherapistIcons";

type Verification = "INCOMPLETE" | "PENDING_REVIEW" | "APPROVED" | "REJECTED";
type PatientRow = { linkId: string; status: "PENDING" | "ACTIVE"; requestedAt: string; patientId: string | null; patientCode: string | null; name: string | null; nextSession: { scheduledAt: string; sceneName: string | null } | null; lastSessionAt: string | null; completedSessions: number };

const greeting = () => { const h = new Date().getHours(); return h < 12 ? "Good morning" : h < 18 ? "Good afternoon" : "Good evening"; };
const patientLabel = (p: { name: string | null; patientCode: string | null }) => p.name ?? `Patient #${p.patientCode ?? ""}`;
const toLocalInput = (date: Date) => new Date(date.getTime() - date.getTimezoneOffset() * 60000).toISOString().slice(0, 16);

function VerificationBanner({ status }: { status: Verification }) {
  if (status === "APPROVED") return null;
  const text: Record<Exclude<Verification, "APPROVED">, ReactNode> = {
    INCOMPLETE: <><strong>Finish your verification.</strong> Add your professional details and documents, then submit them. You can add patients and schedule sessions once your profile is approved.</>,
    PENDING_REVIEW: <><strong>Your profile is waiting for verification.</strong> Our team is reviewing your documents. You can add patients and schedule sessions once it's approved.</>,
    REJECTED: <><strong>Your verification needs attention.</strong> Check the reviewer's note, update your details and submit again.</>,
  };
  return (
    <div className="th-banner" role="status">
      <ClockIcon />
      <p>{text[status]} <Link href="/therapist/verification">Open verification</Link></p>
    </div>
  );
}

/* ================================================================== workspace */

type Dashboard = { verificationStatus: Verification; stats: { sessionsToday: number; activePatients: number; pendingRequests: number; completedThisMonth: number }; today: TherapySession[]; upcoming: TherapySession[] };

function Workspace({ user }: { user: SessionUser }) {
  const dayStart = useMemo(() => { const d = new Date(); d.setHours(0, 0, 0, 0); return d.toISOString(); }, []);
  const { data, error, loading, reload } = useApi<Dashboard>(`/dashboard?dayStart=${encodeURIComponent(dayStart)}`);
  const date = new Date();
  const dateLabel = `${date.toLocaleDateString(undefined, { weekday: "long" })}, ${date.toLocaleDateString(undefined, { day: "numeric", month: "short" })}`;
  return (
    <Shell user={user} tab="home">
      <div className="th-wide">
        <Heading kicker="THERAPIST WORKSPACE" title={`${greeting()}, Dr. ${user.firstName}`}>{dateLabel} · Your practice at a glance</Heading>
        {data && <VerificationBanner status={data.verificationStatus} />}
        {loading && <Loading />}
        {error && <ErrorState error={error} onRetry={reload} />}
        {data && (
          <>
            <dl className="th-stats">
              <div><dt>SESSIONS TODAY</dt><dd>{data.stats.sessionsToday}</dd></div>
              <div><dt>ACTIVE PATIENTS</dt><dd>{data.stats.activePatients}</dd></div>
              <div><dt>ACCESS REQUESTS</dt><dd>{data.stats.pendingRequests ? `${data.stats.pendingRequests} waiting` : "None"}</dd></div>
              <div><dt>COMPLETED THIS MONTH</dt><dd>{data.stats.completedThisMonth}</dd></div>
            </dl>
            <div className="th-columns">
              <section className="th-panel" aria-labelledby="today-title">
                <div className="th-panel-head"><h2 id="today-title">Today’s appointments</h2><Link className="th-chip" href="/therapist/schedule">View schedule</Link></div>
                {data.today.length === 0 && <p className="th-empty">No sessions today.</p>}
                <SessionRows sessions={data.today} timeOnly />
                {data.upcoming.length > 0 && <><h3 className="th-subtitle">Coming up</h3><SessionRows sessions={data.upcoming} /></>}
                <h3 className="th-subtitle">Quick actions</h3>
                <div className="th-chip-row">
                  <Link className="th-chip" href="/therapist/sessions/new">New session</Link>
                  <Link className="th-chip" href="/therapist/scenes">Open VR Scene Library</Link>
                  <Link className="th-chip" href="/therapist/patients#add-patient">Add a patient</Link>
                  <Link className="th-chip" href="/therapist/profile">Edit profile</Link>
                </div>
              </section>
              <section className="th-panel" aria-labelledby="ai-title">
                <div className="th-panel-head"><h2 id="ai-title">✦ AI scene assistant</h2><span className="th-tag">Coming soon</span></div>
                <p className="th-muted">The assistant will turn instructions like “Move the patient further away from the pool” into scene changes that you approve before they reach the VR headset.</p>
                <p className="th-muted">It isn't connected yet, so MindWell shows no AI insights or suggestions. You make every clinical decision.</p>
                <Link className="th-button th-button--primary" href="/therapist/sessions/new">Plan a VR session <span aria-hidden="true">→</span></Link>
              </section>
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
              <strong>{timeOnly ? formatTime(s.scheduledAt) : formatDateTime(s.scheduledAt)} · {s.patient ? patientLabel(s.patient) : "Patient"}</strong>
              <span>{s.scene ? s.scene.name : "No scene selected"} · {s.plannedMinutes} min</span>
            </div>
            {s.status === "SCHEDULED" ? <span className={`th-chip${s.scene ? " is-active" : ""}`}>{s.scene ? "Prepare VR" : "Open"}</span> : <SessionStatusBadge status={s.status} />}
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
    documents: { id: string; documentType: string; fileName: string; sizeBytes: number | null; reviewStatus: string; uploadedAt: string }[];
    latestReview: { decision: string; rejectionReason: string | null; reviewedAt: string } | null;
  };
};
const DOC_TYPES = [
  { value: "LICENSE", label: "Professional license" },
  { value: "DEGREE_CERTIFICATE", label: "Degree certificate" },
  { value: "PROFESSIONAL_CERTIFICATE", label: "Professional certificate" },
  { value: "OTHER", label: "National ID or other" },
];

function VerificationPage({ user }: { user: SessionUser }) {
  const { refresh } = useAuth();
  const { data, error, loading, reload, setData } = useApi<TherapistProfileData>("/profile");
  const [docType, setDocType] = useState("LICENSE");
  const [busy, setBusy] = useState(""); const [message, setMessage] = useState<{ kind: "error" | "success"; text: string } | null>(null);
  const status = data?.therapist.verificationStatus;
  const editable = status === "INCOMPLETE" || status === "REJECTED";

  async function upload(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0]; event.target.value = "";
    if (!file) return;
    setMessage(null);
    if (!["application/pdf", "image/png", "image/jpeg"].includes(file.type)) { setMessage({ kind: "error", text: "Upload a PDF, PNG or JPG file." }); return; }
    if (file.size > 5 * 1024 * 1024) { setMessage({ kind: "error", text: "Files must be 5 MB or smaller." }); return; }
    setBusy("upload");
    try {
      const dataUrl = await new Promise<string>((resolve, reject) => { const r = new FileReader(); r.onload = () => resolve(String(r.result)); r.onerror = () => reject(r.error); r.readAsDataURL(file); });
      await api("/therapist/documents", { body: { documentType: docType, fileName: file.name, mimeType: file.type, data: dataUrl.split(",")[1] } });
      setMessage({ kind: "success", text: `${file.name} uploaded.` }); await reload();
    } catch (err) { setMessage({ kind: "error", text: errorMessage(err) }); } finally { setBusy(""); }
  }
  async function remove(id: string) {
    setBusy(id);
    try { await api(`/therapist/documents/${id}`, { method: "DELETE" }); await reload(); } catch (err) { setMessage({ kind: "error", text: errorMessage(err) }); } finally { setBusy(""); }
  }
  async function submit() {
    setBusy("submit"); setMessage(null);
    try { setData(await api<TherapistProfileData>("/therapist/verification/submit", { method: "POST" })); await refresh(); setMessage({ kind: "success", text: "Submitted. We'll notify you when the review is done." }); }
    catch (err) { setMessage({ kind: "error", text: errorMessage(err) }); } finally { setBusy(""); }
  }
  const t = data?.therapist;
  const checks = t ? [
    { ok: Boolean(t.professionalTitle), label: "Professional title" },
    { ok: Boolean(t.specialization), label: "Specialization" },
    { ok: Boolean(t.licenseNumber), label: "License number" },
    { ok: t.documents.some((d) => d.documentType === "LICENSE" || d.documentType === "DEGREE_CERTIFICATE"), label: "License or degree certificate uploaded" },
  ] : [];
  return (
    <Shell user={user} tab="settings" back="/therapist/settings">
      <div className="th-narrow th-narrow--wide">
        <Heading kicker="ACCOUNT REVIEW" title="Verification">Patients can only find and work with verified therapists.</Heading>
        {loading && <Loading />}
        {error && <ErrorState error={error} onRetry={reload} />}
        {t && (
          <>
            <div className={`th-verify-state is-${t.verificationStatus.toLowerCase()}`}>
              <strong>{{ INCOMPLETE: "Not submitted yet", PENDING_REVIEW: "Waiting for review", APPROVED: "Verified", REJECTED: "Needs attention" }[t.verificationStatus]}</strong>
              <span>{t.verificationStatus === "PENDING_REVIEW" && t.submittedAt ? `Submitted ${formatDate(t.submittedAt)}. Documents can't be changed during the review.` : t.verificationStatus === "APPROVED" ? "You can add patients and schedule sessions." : "Complete the checklist below and submit."}</span>
              {t.verificationStatus === "REJECTED" && t.latestReview?.rejectionReason && <p className="th-review-note"><strong>Reviewer's note:</strong> {t.latestReview.rejectionReason}</p>}
            </div>
            <section className="th-card">
              <h2 className="th-section-label">CHECKLIST</h2>
              <ul className="th-checklist">{checks.map((c) => <li key={c.label} className={c.ok ? "is-done" : ""}>{c.ok ? <CheckIcon /> : <span className="th-check-empty" />}{c.label}</li>)}</ul>
              {editable && <Link className="th-text-button" href="/therapist/profile">Edit professional details</Link>}
            </section>
            <section className="th-card">
              <h2 className="th-section-label">DOCUMENTS</h2>
              {t.documents.length === 0 && <p className="th-muted">No documents uploaded yet.</p>}
              <ul className="th-doc-list">
                {t.documents.map((d) => (
                  <li key={d.id}>
                    <div><strong>{DOC_TYPES.find((x) => x.value === d.documentType)?.label}</strong><span>{d.fileName}{d.sizeBytes ? ` · ${Math.ceil(d.sizeBytes / 1024)} KB` : ""} · {formatDate(d.uploadedAt)}</span></div>
                    <a className="th-chip" href={`${API_BASE}/api/therapist/documents/${d.id}/file`} target="_blank" rel="noreferrer">View</a>
                    {editable && <button type="button" className="th-chip is-muted" disabled={busy === d.id} onClick={() => remove(d.id)}>Remove</button>}
                  </li>
                ))}
              </ul>
              {editable && (
                <div className="th-upload-row">
                  <label className="th-field"><span>Document type</span>
                    <select className="th-select" value={docType} onChange={(e) => setDocType(e.target.value)}>{DOC_TYPES.map((d) => <option key={d.value} value={d.value}>{d.label}</option>)}</select>
                  </label>
                  <label className={`th-button th-button--light th-file-button${busy === "upload" ? " is-busy" : ""}`}>
                    {busy === "upload" ? "Uploading…" : "Upload file"}
                    <input className="th-sr" type="file" accept="application/pdf,image/png,image/jpeg" onChange={upload} disabled={busy === "upload"} />
                  </label>
                  <p className="th-fineprint">PDF, PNG or JPG, up to 5 MB. Files are only visible to you and MindWell reviewers.</p>
                </div>
              )}
            </section>
            {message && <Notice kind={message.kind}>{message.text}</Notice>}
            {editable && <button type="button" className="th-button th-button--primary" disabled={busy === "submit" || checks.some((c) => !c.ok)} onClick={submit}>{busy === "submit" ? "Submitting…" : "Submit for review"}</button>}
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
        <Heading kicker="THERAPIST SCHEDULE" title="Sessions" actions={<Link className="th-button th-button--primary th-button--small" href="/therapist/sessions/new">New session</Link>}>Sessions you planned with your patients.</Heading>
        <div className="th-chip-row" role="group" aria-label="Show sessions">
          <Chip active={view === "upcoming"} onClick={() => navigate("/therapist/schedule")}>Upcoming</Chip>
          <Chip active={view === "past"} onClick={() => navigate("/therapist/schedule?view=past")}>Completed</Chip>
          <Chip active={view === "cancelled"} onClick={() => navigate("/therapist/schedule?view=cancelled")}>Cancelled</Chip>
        </div>
        {loading && <Loading />}
        {error && <ErrorState error={error} onRetry={reload} />}
        {data && data.sessions.length === 0 && <Empty>{view === "upcoming" ? "No upcoming sessions. Create one from a patient's page or with New session." : view === "past" ? "No completed sessions yet." : "No cancelled sessions."}</Empty>}
        <ul className="th-stack">
          {data?.sessions.map((s) => (
            <li key={s.id}>
              <Link className={`th-card th-appointment is-${s.status.toLowerCase()}`} href={`/therapist/sessions/${s.id}`}>
                <div className="th-appointment-head"><h2>{formatDateTime(s.scheduledAt)}</h2><SessionStatusBadge status={s.status} /></div>
                <p className="th-appointment-patient">{s.patient ? patientLabel(s.patient) : ""}</p>
                <p className="th-appointment-meta">{s.status === "CANCELLED" ? s.cancelReason : `${s.scene?.name ?? "No scene selected"} · ${s.plannedMinutes} min`}</p>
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
    setForm({ firstName: data.user.firstName, lastName: data.user.lastName, phone: data.user.phone ?? "", professionalTitle: t.professionalTitle ?? "", specialization: t.specialization ?? "", licenseNumber: t.licenseNumber ?? "", bio: t.bio ?? "", clinicAddress: t.clinicAddress ?? "", hasVrHeadset: t.hasVrHeadset == null ? "" : t.hasVrHeadset ? "yes" : "no" });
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
          ...(licenseLocked ? {} : { licenseNumber: nullable(form.licenseNumber) }),
        },
      });
      await refresh(); await reload(); setMessage({ kind: "success", text: "Your profile was saved." });
    } catch (err) { setMessage({ kind: "error", text: errorMessage(err) }); } finally { setBusy(false); }
  }
  return (
    <Shell user={user} back="/therapist/settings" tab="settings">
      {loading && <Loading />}
      {error && <ErrorState error={error} onRetry={reload} />}
      {data && (
        <form className="th-form th-form--wide" onSubmit={submit} noValidate>
          <Heading kicker="PERSONAL INFORMATION" title="Edit profile" />
          <div className="th-form-grid">
            {field("firstName", "First name", { autoComplete: "given-name", required: true })}
            {field("lastName", "Last name", { autoComplete: "family-name", required: true })}
          </div>
          <label className="th-field"><span>Email</span><input value={data.user.email} readOnly aria-describedby="email-note" /></label>
          <p id="email-note" className="th-fineprint">To change your email, contact support from the Support page.</p>
          {field("phone", "Phone", { type: "tel", autoComplete: "tel", placeholder: "+20 100 000 0000" })}
          <h2 className="th-section-label">PROFESSIONAL DETAILS</h2>
          {field("professionalTitle", "Professional title", { placeholder: "e.g. Clinical psychologist" })}
          {field("specialization", "Specialization", { placeholder: "e.g. Anxiety and phobias" })}
          {field("licenseNumber", "License number", { readOnly: licenseLocked, "aria-describedby": licenseLocked ? "license-note" : undefined })}
          {licenseLocked && <p id="license-note" className="th-fineprint">Your license number is locked during and after verification.</p>}
          {field("clinicAddress", "Clinic address", { autoComplete: "street-address" })}
          <label className="th-field"><span>About you</span><textarea className="th-textarea" rows={4} value={form.bio ?? ""} maxLength={1500} onChange={(e) => setForm({ ...form, bio: e.target.value })} placeholder="Your approach and experience, shown to your patients." /></label>
          <label className="th-field"><span>Do you have a VR headset?</span>
            <select className="th-select" value={form.hasVrHeadset ?? ""} onChange={(e) => setForm({ ...form, hasVrHeadset: e.target.value })}><option value="">Not specified</option><option value="yes">Yes</option><option value="no">No</option></select>
          </label>
          {message && <Notice kind={message.kind}>{message.text}</Notice>}
          <button className="th-button th-button--light" disabled={busy}>{busy ? "Saving…" : "Save changes"}</button>
        </form>
      )}
    </Shell>
  );
}

export function SettingsRow({ icon, label, href, onClick, soon, danger }: { icon: ReactNode; label: string; href?: string; onClick?: () => void; soon?: boolean; danger?: boolean }) {
  const content = <><span className="th-settings-icon">{icon}</span><span className="th-settings-label">{label}</span>{soon ? <span className="th-tag">Coming soon</span> : !danger && <ChevronRightIcon className="th-row-chevron" />}</>;
  if (soon) return <li><div className="th-settings-row is-disabled" aria-disabled="true">{content}</div></li>;
  if (href) return <li><Link className="th-settings-row" href={href}>{content}</Link></li>;
  return <li><button type="button" className={`th-settings-row${danger ? " is-danger" : ""}`} onClick={onClick}>{content}</button></li>;
}

function Settings({ user }: { user: SessionUser }) {
  const signOut = useSignOut();
  return (
    <Shell user={user} tab="settings">
      <div className="th-wide th-settings">
        <Heading kicker="YOUR MINDWELL" title="Settings">Manage your account and app preferences.</Heading>
        <div className="th-settings-grid">
          <div>
            <section><h2 className="th-section-label">ACCOUNT</h2><ul className="th-settings-list">
              <SettingsRow icon={<PersonIcon />} label="Personal information" href="/therapist/profile" />
              <SettingsRow icon={<ShieldIcon />} label="Verification" href="/therapist/verification" />
            </ul></section>
            <section><h2 className="th-section-label">PREFERENCES</h2><ul className="th-settings-list">
              <SettingsRow icon={<BellIcon />} label="Notifications" href="/therapist/notifications" />
              <SettingsRow icon={<GlobeIcon />} label="Language" soon />
            </ul></section>
          </div>
          <div>
            <section><h2 className="th-section-label">SUPPORT</h2><ul className="th-settings-list">
              <SettingsRow icon={<HelpIcon />} label="Help and support" href="/support" />
              <SettingsRow icon={<SignOutIcon />} label={signOut.busy ? "Signing out…" : "Sign out"} onClick={signOut.run} danger />
            </ul></section>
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
        <Heading kicker="PATIENTS" title="Your patients">Organize the people you support. Their privacy stays in their hands.</Heading>
        {search.get("cancelled") === "1" && <Notice kind="success">Request cancelled. The patient won't see it anymore.</Notice>}
        {search.get("removed") === "1" && <Notice kind="success">Patient removed. Their upcoming sessions with you were cancelled.</Notice>}
        <div className="th-columns">
          <section className="th-panel" aria-label="Patient list">
            <label className="th-search"><SearchIcon /><span className="th-sr">Search patients</span><input type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search by name or patient code" /></label>
            <div className="th-chip-row" role="group" aria-label="Filter patients">
              <Chip active={filter === "all"} onClick={() => setFilter("all")}>All</Chip>
              <Chip active={filter === "active"} onClick={() => setFilter("active")}>Active · {rows.filter((r) => r.status === "ACTIVE").length}</Chip>
              <Chip active={filter === "waiting"} onClick={() => setFilter("waiting")}>Waiting · {rows.filter((r) => r.status === "PENDING").length}</Chip>
            </div>
            {loading && <Loading />}
            {error && <ErrorState error={error} onRetry={reload} />}
            {data && shown.length === 0 && <p className="th-empty">{rows.length ? "No patients match your search." : "No patients yet. Ask your patient for their 9-digit code and send a request."}</p>}
            <ul className="th-rows">
              {shown.map((p) => (
                <li key={p.linkId}>
                  <Link className="th-row th-row--link" href={p.status === "PENDING" ? `/therapist/patients/requests/${p.linkId}` : `/therapist/patients/${p.patientId}`}>
                    <div>
                      <strong>{patientLabel(p)}</strong>
                      <span>{p.status === "PENDING" ? `Request sent ${timeAgo(p.requestedAt)} · Waiting for the patient to accept` : p.nextSession ? `Next session ${formatDateTime(p.nextSession.scheduledAt)}` : p.lastSessionAt ? `Last session ${formatDate(p.lastSessionAt)}` : `${p.completedSessions} completed sessions`}</span>
                    </div>
                    <span className={`th-chip${p.status === "PENDING" ? " is-muted" : ""}`}>{p.status === "PENDING" ? "Pending" : "Open"}</span>
                  </Link>
                </li>
              ))}
            </ul>
          </section>
          <section className="th-panel" id="add-patient" aria-labelledby="add-title">
            <h2 id="add-title">Add a patient</h2>
            {!verified && <p className="th-muted">You can send requests once your profile is verified. <Link href="/therapist/verification">Open verification</Link></p>}
            <form className="th-add-form" onSubmit={submit} noValidate>
              <label className="th-field"><span>Enter patient code</span>
                <input ref={codeRef} inputMode="numeric" autoComplete="off" maxLength={11} value={code} placeholder="9-digit code, e.g. 123456789" disabled={!verified}
                  onChange={(e) => { setCode(e.target.value.replace(/[^\d ]/g, "")); setFormError(""); }} aria-invalid={!!formError} aria-describedby="code-help" />
              </label>
              <p id="code-help" className="th-fineprint">Patients find their code at the top of their MindWell dashboard.</p>
              <Notice kind="error">{formError}</Notice>
              <button className="th-button th-button--primary" disabled={!verified || busy || digits.length !== 9}>{busy ? "Sending…" : <>Send access request <span aria-hidden="true">→</span></>}</button>
            </form>
            <div className="th-note"><span className="th-kicker">PRIVACY</span><p>You see a patient’s data only after they accept. They can remove your access at any time.</p></div>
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
          <Heading kicker="PATIENT ACCESS" title="Waiting for accept">We've asked the patient to approve access to their data. You'll be notified when they respond.</Heading>
          <dl className="th-card th-details">
            <div><dt>PATIENT CODE</dt><dd className="th-code">{link.patientCode}</dd></div>
            <div><dt>STATUS</dt><dd>Waiting for the patient</dd></div>
            <div><dt>REQUEST SENT</dt><dd>{timeAgo(link.requestedAt)}</dd></div>
          </dl>
          <p className="th-fineprint th-center">The patient gets a notification and can accept or deny.</p>
          <Notice kind="error">{actionError}</Notice>
          <button type="button" className="th-button th-button--outline" onClick={() => setConfirming(true)}>Cancel request</button>
        </div>
      )}
      {link && link.status !== "PENDING" && (
        <div className="th-result">
          <span className={`th-result-badge${link.status === "ACTIVE" ? "" : " is-denied"}`}>{link.status === "ACTIVE" ? <CheckIcon /> : <CloseIcon />}</span>
          <span className="th-kicker">THERAPIST ACCESS</span>
          <h1>{link.status === "ACTIVE" ? "Access granted!" : link.status === "DECLINED" ? "Access denied" : "Request closed"}</h1>
          <p>{link.status === "ACTIVE" ? `${link.name} accepted your request.` : link.status === "DECLINED" ? `Patient #${link.patientCode} denied your request.` : "This request is no longer active."}</p>
          {link.status === "ACTIVE" && link.patientId
            ? <Link className="th-button th-button--primary" href={`/therapist/patients/${link.patientId}`}>Open patient profile <span aria-hidden="true">→</span></Link>
            : <Link className="th-button th-button--light" href="/therapist">Back to dashboard <span aria-hidden="true">→</span></Link>}
        </div>
      )}
      {confirming && (
        <ConfirmDialog title="Cancel this request?" cancelLabel="Keep waiting" confirmLabel="Yes, cancel request" busy={busy} onCancel={() => setConfirming(false)} onConfirm={cancel}>
          The patient won’t see this request anymore. You can send a new one at any time.
        </ConfirmDialog>
      )}
    </Shell>
  );
}

type PatientDetail = { patient: { id: string; name: string; email: string; patientCode: string | null; linkedSince: string | null; sharesProfile: boolean; profile: { gender: string | null; dateOfBirth: string | null; supportPreferences: string[] } | null }; sessions: TherapySession[] };

function PatientPage({ user, patientId }: { user: SessionUser; patientId: string }) {
  const { data, error, loading, reload } = useApi<PatientDetail>(`/therapist/patients/${patientId}`);
  const [confirming, setConfirming] = useState(false); const [busy, setBusy] = useState(false); const [actionError, setActionError] = useState("");
  const completed = data?.sessions.filter((s) => s.status === "COMPLETED") ?? [];
  const measured = completed.filter((s) => s.anxietyBefore != null && s.anxietyAfter != null);
  async function remove() {
    setBusy(true);
    try { await api(`/therapist/patients/${patientId}`, { method: "DELETE" }); navigate("/therapist/patients?removed=1"); }
    catch (err) { setActionError(errorMessage(err)); setConfirming(false); } finally { setBusy(false); }
  }
  return (
    <Shell user={user} tab="patients" back="/therapist/patients">
      {loading && <div className="th-narrow"><Loading /></div>}
      {error && <div className="th-narrow"><ErrorState error={error} onRetry={reload} /></div>}
      {data && (
        <div className="th-wide">
          <Heading kicker="PATIENT DATA" title={data.patient.name} actions={<Link className="th-button th-button--primary th-button--small" href={`/therapist/sessions/new?patient=${patientId}`}>New session</Link>}>
            {data.patient.linkedSince ? `Connected since ${formatDate(data.patient.linkedSince)}` : "Connected"}
          </Heading>
          <div className="th-columns th-columns--even">
            <div className="th-stack-col">
              <dl className="th-light-card th-patient-details">
                <div><dt>PATIENT CODE</dt><dd>{data.patient.patientCode}</dd></div>
                <div><dt>EMAIL</dt><dd className="th-break">{data.patient.email}</dd></div>
                {data.patient.profile && <>
                  <div><dt>GENDER</dt><dd>{data.patient.profile.gender ?? "Not specified"}</dd></div>
                  <div><dt>DATE OF BIRTH</dt><dd>{data.patient.profile.dateOfBirth ? formatDate(data.patient.profile.dateOfBirth) : "Not specified"}</dd></div>
                  <div className="th-span"><dt>LOOKING FOR SUPPORT WITH</dt><dd>{data.patient.profile.supportPreferences.length ? data.patient.profile.supportPreferences.join(", ") : "Not specified"}</dd></div>
                </>}
              </dl>
              {!data.patient.sharesProfile && <p className="th-fineprint">This patient hasn't chosen to share their profile details (gender, date of birth, support preferences).</p>}
              <section className="th-card">
                <h2 className="th-section-label">ANXIETY IN COMPLETED SESSIONS (0–10)</h2>
                {measured.length === 0 ? <p className="th-muted">Recorded before and after each completed session. Nothing recorded yet.</p> : (
                  <ul className="th-trend">{measured.slice(0, 8).map((s) => (
                    <li key={s.id}><span>{formatDate(s.endedAt ?? s.scheduledAt)}</span>
                      <span className="th-trend-bar" aria-label={`Before ${s.anxietyBefore}, after ${s.anxietyAfter}`}><i style={{ width: `${s.anxietyBefore! * 10}%` }} className="is-before" /><i style={{ width: `${s.anxietyAfter! * 10}%` }} className="is-after" /></span>
                      <strong>{s.anxietyBefore} → {s.anxietyAfter}</strong></li>
                  ))}</ul>
                )}
                {measured.length > 0 && <p className="th-fineprint"><span className="th-legend is-before" /> Before <span className="th-legend is-after" /> After</p>}
              </section>
            </div>
            <section className="th-panel th-panel--auto" aria-labelledby="history-title">
              <div className="th-panel-head"><h2 id="history-title">Session history</h2><span className="th-tag">{completed.length} completed</span></div>
              {data.sessions.length === 0 && <p className="th-empty">No sessions with this patient yet.</p>}
              <ul className="th-rows">
                {data.sessions.map((s) => (
                  <li key={s.id}><Link className="th-row th-row--link" href={`/therapist/sessions/${s.id}`}>
                    <div><strong>{formatDateTime(s.scheduledAt)}</strong><span>{s.scene?.name ?? "No scene"} · {s.plannedMinutes} min</span></div>
                    <SessionStatusBadge status={s.status} />
                  </Link></li>
                ))}
              </ul>
            </section>
          </div>
          <Notice kind="error">{actionError}</Notice>
          <button type="button" className="th-text-button th-danger-link" onClick={() => setConfirming(true)}>Remove patient from your list</button>
        </div>
      )}
      {confirming && (
        <ConfirmDialog title="Remove this patient?" confirmLabel="Yes, remove" busy={busy} onCancel={() => setConfirming(false)} onConfirm={remove}>
          You'll lose access to their data and their upcoming sessions with you will be cancelled. To work together again, you'll need to send a new request.
        </ConfirmDialog>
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
        <Heading kicker="VR SCENE LIBRARY" title="Choose an environment">Pick a scene for a session and set where the exposure starts. Settings are applied by the MindWell VR application.</Heading>
        {loading && <Loading />}
        {error && <ErrorState error={error} onRetry={reload} />}
        <ul className="th-scene-grid">
          {data?.scenes.map((scene) => (
            <li key={scene.id} className="th-scene-card">
              <SceneArt slug={scene.slug} />
              <div className="th-scene-body">
                <span className="th-kicker">{scene.category.toUpperCase()}</span>
                <h2>{scene.name}</h2>
                <p>{scene.summary}</p>
                <p className="th-muted"><strong>Purpose:</strong> {scene.therapeuticPurpose}</p>
                <button type="button" className="th-text-button" aria-expanded={open === scene.id} onClick={() => setOpen(open === scene.id ? null : scene.id)}>{open === scene.id ? "Hide settings" : `Available settings (${scene.parameters.length})`}</button>
                {open === scene.id && (
                  <dl className="th-param-list">{scene.parameters.map((p) => (
                    <div key={p.key}><dt>{p.label}</dt><dd>{p.type === "number" ? `${p.min}–${p.max}${p.unit ? ` ${p.unit}` : ""}, default ${formatValue(p, p.default)}` : p.type === "enum" ? p.options.map((o) => o.label).join(" / ") : `On / Off, default ${formatValue(p, p.default)}`}</dd></div>
                  ))}</dl>
                )}
                <Link className="th-button th-button--primary" href={`/therapist/sessions/new?scene=${scene.id}`}>Use in a new session <span aria-hidden="true">→</span></Link>
              </div>
            </li>
          ))}
        </ul>
        <p className="th-demo-note">More scenes will appear here as they are added to the VR application.</p>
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
  const [busy, setBusy] = useState(false); const [error, setError] = useState("");
  const active = (patients.data?.patients ?? []).filter((p) => p.status === "ACTIVE");
  const scene = scenes.data?.scenes.find((s) => s.id === sceneId);
  useEffect(() => { if (scene) setConfig(defaultsOf(scene.parameters)); }, [scene]);
  const verified = user.therapistVerificationStatus === "APPROVED";
  async function submit(event: FormEvent) {
    event.preventDefault(); setError("");
    if (!patientId) { setError("Choose a patient."); return; }
    const date = new Date(when);
    if (Number.isNaN(date.getTime()) || date.getTime() < Date.now()) { setError("Choose a date and time in the future."); return; }
    setBusy(true);
    try {
      const r = await api<{ session: TherapySession }>("/sessions", { body: { patientId, scheduledAt: date.toISOString(), plannedMinutes: minutes, ...(goal.trim() ? { goal: goal.trim() } : {}), ...(sceneId ? { sceneId, sceneConfig: config } : {}) } });
      navigate(`/therapist/sessions/${r.session.id}`);
    } catch (err) { setError(errorMessage(err)); } finally { setBusy(false); }
  }
  return (
    <Shell user={user} tab="sessions" back="/therapist/schedule">
      <form className="th-wide" onSubmit={submit} noValidate>
        <Heading kicker="NEW SESSION" title="Plan a session">Choose the patient, time and scene. You can change the plan until the session starts.</Heading>
        {!verified && <VerificationBanner status={user.therapistVerificationStatus ?? "INCOMPLETE"} />}
        {(patients.loading || scenes.loading) && <Loading />}
        {patients.error && <ErrorState error={patients.error} onRetry={patients.reload} />}
        {patients.data && active.length === 0 && <Notice kind="info">You don't have any active patients yet. <Link href="/therapist/patients#add-patient">Add a patient</Link> first.</Notice>}
        <div className="th-columns">
          <section className="th-panel th-panel--auto">
            <h2>Details</h2>
            <label className="th-field"><span>Patient</span>
              <select className="th-select" value={patientId} onChange={(e) => setPatientId(e.target.value)} required>
                <option value="">Choose a patient</option>
                {active.map((p) => <option key={p.patientId} value={p.patientId!}>{p.name} · #{p.patientCode}</option>)}
              </select>
            </label>
            <div className="th-form-grid">
              <label className="th-field"><span>Date and time</span><input type="datetime-local" value={when} min={toLocalInput(new Date())} onChange={(e) => setWhen(e.target.value)} required /></label>
              <label className="th-field"><span>Planned length</span>
                <select className="th-select" value={minutes} onChange={(e) => setMinutes(Number(e.target.value))}>{[10, 15, 20, 30, 45, 60].map((m) => <option key={m} value={m}>{m} min</option>)}</select>
              </label>
            </div>
            <label className="th-field"><span>Goal for the session (private)</span><textarea className="th-textarea" rows={3} maxLength={500} value={goal} onChange={(e) => setGoal(e.target.value)} placeholder="e.g. Start 6 m from the pool and move closer if anxiety is 5 or lower." /></label>
          </section>
          <section className="th-panel th-panel--auto">
            <h2>Scene</h2>
            <div className="th-scene-pick" role="radiogroup" aria-label="Scene">
              {scenes.data?.scenes.map((s) => (
                <button key={s.id} type="button" role="radio" aria-checked={sceneId === s.id} className={`th-scene-option${sceneId === s.id ? " is-active" : ""}`} onClick={() => setSceneId(s.id)}>
                  <SceneArt slug={s.slug} /><span><strong>{s.name}</strong><small>{s.summary}</small></span>
                </button>
              ))}
              <button type="button" role="radio" aria-checked={sceneId === ""} className={`th-scene-option th-scene-option--none${sceneId === "" ? " is-active" : ""}`} onClick={() => setSceneId("")}><span><strong>Decide later</strong><small>Choose the scene before the session starts.</small></span></button>
            </div>
            {scene && <><h3 className="th-subtitle">Starting settings</h3><SceneConfigEditor parameters={scene.parameters} value={config} onChange={setConfig} /></>}
          </section>
        </div>
        <Notice kind="error">{error}</Notice>
        <button className="th-button th-button--primary th-button--cta" disabled={busy || !verified || !active.length}>{busy ? "Creating…" : "Create session"}</button>
      </form>
    </Shell>
  );
}

/* ================================================================== session workspace */

type SessionEvent = { id: string; source: string; type: string; payload: Record<string, unknown> | null; createdAt: string };
type Command = { id: string; origin: string; instruction: string | null; changes: { parameter: string; value: unknown; previous: unknown }[]; status: string; createdAt: string; failureReason: string | null };

const EVENT_TEXT: Record<string, string> = {
  "session.created": "Session created", "session.started": "Session started", "session.completed": "Session completed", "session.cancelled": "Session cancelled",
  "vr.pairing_code_issued": "Pairing code created", "vr.connected": "VR application connected", "vr.reconnected": "VR application reconnected",
  "vr.disconnected": "VR application disconnected", "vr.disconnected_by_therapist": "You disconnected the VR application", "vr.connection_lost": "Connection to the VR application lost",
  "vr.state_changed": "VR application state changed", "command.approved": "Scene change sent", "command.rejected": "Proposed change rejected",
  "command.applied": "VR application applied a scene change", "command.failed": "VR application could not apply a change",
  "vr.scene.loaded": "Scene loaded in VR", "vr.scene.started": "Scene started in VR", "vr.scene.paused": "Scene paused in VR", "vr.scene.resumed": "Scene resumed in VR",
  "vr.scene.stopped": "Scene stopped in VR", "vr.patient.stop_requested": "Patient asked to stop", "vr.parameter.applied": "Setting applied in VR", "vr.error": "VR application reported an error",
  "vr.suds.reported": "Patient rated distress", "vr.stage.changed": "Exposure stage changed", "vr.stage.summary": "Stage finished",
  "vr.cybersickness.reported": "Patient reported how their body feels", "vr.patient.interaction": "Patient interacted with the water",
  "vr.briefing.completed": "Breathing briefing completed", "vr.consent.confirmed": "Patient confirmed they are ready",
};
const INTERACTION_TEXT: Record<string, string> = { touched_water: "touched the water", held_float: "took hold of the float", released_float: "let go of the float", entered_water: "stepped into the water", sat_at_edge: "sat at the edge" };

/** Extra detail for VR events, so the activity list reads on its own. */
function eventDetail(e: SessionEvent): string {
  const p = e.payload ?? {};
  switch (e.type) {
    case "vr.state_changed": return p.state ? `: ${String(p.state).toLowerCase()}` : "";
    case "vr.suds.reported": return typeof p.suds === "number" ? `: ${p.suds} / 100` : "";
    case "vr.stage.changed": return typeof p.to === "number" ? `: stage ${p.to}${p.label ? ` (${String(p.label)})` : ""}` : "";
    case "vr.stage.summary": return typeof p.stage === "number" ? `: stage ${p.stage}, ${formatSeconds(Number(p.seconds ?? 0))}${typeof p.sudsPeak === "number" ? `, peak ${p.sudsPeak}` : ""}` : "";
    case "vr.cybersickness.reported": return p.level ? `: ${String(p.level)}` : "";
    case "vr.patient.interaction": return p.kind ? `: ${INTERACTION_TEXT[String(p.kind)] ?? String(p.kind)}` : "";
    case "vr.parameter.applied": return p.parameter ? `: ${String(p.parameter)}` : "";
    default: return "";
  }
}
function formatSeconds(total: number): string { const m = Math.floor(total / 60); const sec = Math.round(total % 60); return m > 0 ? `${m} min ${sec} s` : `${sec} s`; }
const NEXT_STEPS = [{ value: "REPEAT", label: "Repeat this level" }, { value: "RAISE", label: "Raise intensity" }, { value: "LOWER", label: "Lower intensity" }, { value: "OTHER", label: "Other (see notes)" }];
const EXAMPLES = ["Move the patient further away from the pool.", "Reduce the water depth.", "Go back one exposure stage.", "Make the pool hall quieter.", "Make the water calmer and clearer.", "Turn on the breathing guide.", "Ask for a distress rating every minute."];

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
  const events = useApi<{ events: SessionEvent[] }>(`/sessions/${sessionId}/events`);
  const commands = useApi<{ commands: Command[] }>(`/sessions/${sessionId}/commands`);
  const s = data?.session;
  const [vrLive, setVrLive] = useState<{ status: VrStatus; lastSeenAt: string | null; deviceName: string | null; clientState: string | null } | null>(null);
  const [pairing, setPairing] = useState<{ code: string; expiresAt: string } | null>(null);
  const [busy, setBusy] = useState(""); const [message, setMessage] = useState<{ kind: "error" | "success"; text: string } | null>(null);
  const [confirm, setConfirm] = useState<"cancel" | "disconnect" | null>(null);

  // Live updates (VR status, events, command status) over Server-Sent Events.
  useEffect(() => {
    if (!s || s.status === "COMPLETED" || s.status === "CANCELLED") return;
    const source = new EventSource(`${API_BASE}/api/sessions/${sessionId}/stream`, { withCredentials: true });
    source.addEventListener("vr.status", (e) => {
      const m = JSON.parse((e as MessageEvent).data);
      setVrLive({ status: m.vrStatus, lastSeenAt: m.vrLastSeenAt, deviceName: m.vrDeviceName, clientState: m.vrClientState });
      if (m.vrStatus === "CONNECTED") setPairing(null);
    });
    source.addEventListener("session.event", () => void events.reload());
    source.addEventListener("command.updated", () => { void commands.reload(); void reload(); });
    source.addEventListener("session.updated", () => void reload());
    return () => source.close();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [s?.status, sessionId]);

  const vr = s?.vr ? { ...s.vr, ...(vrLive ?? {}) } : null;
  const vrStatus: VrStatus = vr?.status ?? "NOT_CONNECTED";

  async function act<T>(key: string, fn: () => Promise<T>, success?: string) {
    setBusy(key); setMessage(null);
    try { const r = await fn(); if (success) setMessage({ kind: "success", text: success }); return r; }
    catch (err) { setMessage({ kind: "error", text: errorMessage(err) }); return undefined; }
    finally { setBusy(""); }
  }
  const patch = (body: Record<string, unknown>, success?: string) => act("patch", async () => { const r = await api<{ session: TherapySession }>(`/sessions/${sessionId}`, { method: "PATCH", body }); setData(r); }, success);

  if (loading) return <Shell user={user} tab="sessions"><div className="th-narrow"><Loading /></div></Shell>;
  if (error || !s) return <Shell user={user} tab="sessions"><div className="th-narrow"><ErrorState error={error} onRetry={reload} /></div></Shell>;

  const checklist = s.checklist ?? { consent: false, healthScreening: false, stopSignal: false };
  const ready = checklist.consent && checklist.healthScreening && checklist.stopSignal && Boolean(s.scene);
  const editablePlan = s.status === "SCHEDULED";

  return (
    <Shell user={user} tab="sessions" back="/therapist/schedule">
      <div className="th-wide">
        <Heading kicker={s.status === "IN_PROGRESS" ? "LIVE SESSION" : "SESSION"} title={`${s.patient?.name ?? "Patient"} · ${s.scene?.name ?? "No scene yet"}`}
          actions={<SessionStatusBadge status={s.status} />}>
          {formatDateTime(s.scheduledAt)} · {s.plannedMinutes} min{s.startedAt ? ` · started ${formatTime(s.startedAt)}` : ""}{s.durationMinutes != null ? ` · lasted ${s.durationMinutes} min` : ""}
        </Heading>
        {message && <Notice kind={message.kind}>{message.text}</Notice>}
        {s.status === "CANCELLED" && <Notice kind="info">This session was cancelled{s.cancelReason ? `: ${s.cancelReason}` : "."}</Notice>}

        <div className="th-columns">
          <div className="th-stack-col">
            {editablePlan
              ? <PlanEditor session={s} scenes={scenes.data?.scenes ?? []} busy={busy === "patch"} onSave={(body) => patch(body, "Plan saved.")} />
              : <PlanSummary session={s} />}

            {(s.status === "SCHEDULED" || s.status === "IN_PROGRESS") && (
              <section className="th-panel th-panel--auto" aria-labelledby="prep-title">
                <div className="th-panel-head"><h2 id="prep-title">Before you start</h2>{ready && <span className="th-tag is-ok">Ready</span>}</div>
                {([["consent", "Consent on file", "Signed for VR exposure sessions"], ["healthScreening", "Health screening reviewed", "Seizures, dizziness, motion sickness, claustrophobia, panic attacks, heart conditions"], ["stopSignal", "Stop signal agreed", "The patient raises a hand or holds the menu button for one second to pause"]] as const).map(([key, title, hint]) => (
                  <label key={key} className="th-check-row">
                    <input type="checkbox" checked={checklist[key]} disabled={busy === "patch"} onChange={(e) => patch({ checklist: { ...checklist, [key]: e.target.checked } })} />
                    <span><strong>{title}</strong><small>{hint}</small></span>
                  </label>
                ))}
                <h3 className="th-subtitle">Anxiety right now (0–10)</h3>
                <AnxietyScale label="Anxiety before the session" value={s.anxietyBefore} disabled={busy === "patch"} onChange={(v) => patch({ anxietyBefore: v })} />
                <p className="th-fineprint">This is the baseline used in the session results. The patient can stop the session at any time.</p>
                {s.status === "SCHEDULED" && (
                  <button type="button" className="th-button th-button--primary" disabled={!ready || busy === "start"} onClick={() => act("start", async () => { setData(await api(`/sessions/${sessionId}/start`, { method: "POST" })); void events.reload(); })}>
                    {busy === "start" ? "Starting…" : "Start session"}
                  </button>
                )}
                {s.status === "SCHEDULED" && !ready && <p className="th-fineprint">{s.scene ? "Confirm all three items to start." : "Choose a scene and confirm all three items to start."}</p>}
              </section>
            )}

            {(s.status === "IN_PROGRESS" || s.status === "COMPLETED") && <ResultsForm session={s} busy={busy} onComplete={(body) => act("complete", async () => { setData(await api(`/sessions/${sessionId}/complete`, { body })); void events.reload(); }, "Session completed and results saved.")} onSave={(body) => patch(body, "Results saved.")} />}

            {s.status === "SCHEDULED" && <button type="button" className="th-text-button th-danger-link" onClick={() => setConfirm("cancel")}>Cancel this session</button>}
          </div>

          <div className="th-stack-col">
            <section className="th-panel th-panel--auto" aria-labelledby="vr-title" aria-live="polite">
              <div className="th-panel-head"><h2 id="vr-title">VR application</h2><VrBadge status={vrStatus} /></div>
              {s.status === "COMPLETED" || s.status === "CANCELLED" ? <p className="th-muted">The VR connection ended with the session.</p> : (
                <>
                  {vrStatus === "CONNECTED" && vr && <dl className="th-kv"><div><dt>Device</dt><dd>{vr.deviceName}</dd></div><div><dt>State</dt><dd>{vr.clientState ?? "Connected"}</dd></div><div><dt>Last heartbeat</dt><dd>{vr.lastSeenAt ? timeAgo(vr.lastSeenAt) : "—"}</dd></div></dl>}
                  {vrStatus === "WAITING" && (pairing
                    ? <div className="th-pairing"><span>Enter this code in the MindWell VR application</span><strong aria-label={pairing.code.split("").join(" ")}>{pairing.code}</strong><small>Expires at {formatTime(pairing.expiresAt)}. Single use.</small></div>
                    : <p className="th-muted">A pairing code was created{vr?.pairingExpiresAt ? ` and is valid until ${formatTime(vr.pairingExpiresAt)}` : ""}. Create a new code if you no longer have it.</p>)}
                  {vrStatus === "NOT_CONNECTED" && <p className="th-muted">Create a pairing code and enter it in the MindWell VR application on the headset to link it to this session.</p>}
                  {vrStatus === "DISCONNECTED" && <p className="th-muted">The VR application stopped responding{vr?.lastSeenAt ? ` (last seen ${timeAgo(vr.lastSeenAt)})` : ""}. It reconnects on its own if it comes back, or create a new code.</p>}
                  <div className="th-actions">
                    {vrStatus !== "CONNECTED" && <button type="button" className="th-button th-button--light th-button--small" disabled={!s.scene || busy === "pair"} onClick={() => act("pair", async () => { const r = await api<{ pairingCode: string; expiresAt: string; session: TherapySession }>(`/sessions/${sessionId}/vr/pairing`, { method: "POST" }); setPairing({ code: r.pairingCode, expiresAt: r.expiresAt }); setVrLive(null); setData({ session: r.session }); })}>{busy === "pair" ? "Creating…" : vrStatus === "WAITING" ? "New pairing code" : "Create pairing code"}</button>}
                    {(vrStatus === "CONNECTED" || vrStatus === "WAITING" || vrStatus === "DISCONNECTED") && <button type="button" className="th-button th-button--outline th-button--small" onClick={() => setConfirm("disconnect")}>{vrStatus === "CONNECTED" ? "Disconnect" : "Cancel pairing"}</button>}
                  </div>
                  {!s.scene && <p className="th-fineprint">Choose a scene before connecting.</p>}
                  <p className="th-fineprint">On the headset, open the MindWell VR app and enter the code under “Connect to your therapist” on its main menu. The patient can pause or leave at any time in the headset; you can pause with “Pause the exposure” in the live settings.</p>
                </>
              )}
              <div className="th-live-view" aria-label="Live view">
                <VrIcon /><span>Live view from the headset isn't available yet. It will appear here once VR streaming is integrated.</span>
              </div>
            </section>

            {(s.status === "IN_PROGRESS" || s.status === "COMPLETED") && s.scene?.slug && STAGE_NAMES_BY_SCENE[s.scene.slug] && <ExposureMonitor session={s} events={events.data?.events ?? []} />}

            {s.status === "IN_PROGRESS" && <LiveAdjust session={s} connected={vrStatus === "CONNECTED"} commands={commands.data?.commands ?? []} onSent={() => { void commands.reload(); }} />}

            {(s.status === "SCHEDULED" || s.status === "IN_PROGRESS") && <AssistantPanel sessionId={sessionId} hasScene={Boolean(s.scene)} />}

            <section className="th-panel th-panel--auto" aria-labelledby="activity-title">
              <h2 id="activity-title">Session activity</h2>
              {events.data?.events.length === 0 && <p className="th-empty">Nothing recorded yet.</p>}
              <ol className="th-events">
                {events.data?.events.slice().reverse().map((e) => (
                  <li key={e.id}><span className={`th-event-source is-${e.source.toLowerCase()}`}>{e.source === "VR_CLIENT" ? "VR" : e.source === "THERAPIST" ? "You" : "System"}</span>
                    <span>{EVENT_TEXT[e.type] ?? e.type}{eventDetail(e)}</span>
                    <time dateTime={e.createdAt}>{formatTime(e.createdAt)}</time></li>
                ))}
              </ol>
            </section>
          </div>
        </div>
      </div>
      {confirm === "cancel" && (
        <ConfirmDialog title="Cancel this session?" confirmLabel="Yes, cancel session" busy={busy === "cancel"} onCancel={() => setConfirm(null)}
          onConfirm={() => act("cancel", async () => { setData(await api(`/sessions/${sessionId}/cancel`, { body: {} })); setConfirm(null); })}>
          The patient will be notified. This can't be undone; you can schedule a new session instead.
        </ConfirmDialog>
      )}
      {confirm === "disconnect" && (
        <ConfirmDialog title="Disconnect the VR application?" confirmLabel="Disconnect" busy={busy === "disconnect"} onCancel={() => setConfirm(null)}
          onConfirm={() => act("disconnect", async () => { const r = await api<{ session: TherapySession }>(`/sessions/${sessionId}/vr`, { method: "DELETE" }); setData(r); setVrLive(null); setPairing(null); setConfirm(null); })}>
          The headset will lose its link to this session. You can pair it again with a new code.
        </ConfirmDialog>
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
      <h2 id="plan-title">Plan and scene</h2>
      <div className="th-form-grid">
        <label className="th-field"><span>Date and time</span><input type="datetime-local" value={when} onChange={(e) => setWhen(e.target.value)} /></label>
        <label className="th-field"><span>Planned length</span><select className="th-select" value={minutes} onChange={(e) => setMinutes(Number(e.target.value))}>{[10, 15, 20, 30, 45, 60].map((m) => <option key={m} value={m}>{m} min</option>)}</select></label>
      </div>
      <label className="th-field"><span>Goal for today (private)</span><textarea className="th-textarea" rows={2} maxLength={500} value={goal} onChange={(e) => setGoal(e.target.value)} /></label>
      <label className="th-field"><span>Scene</span>
        <select className="th-select" value={sceneId} onChange={(e) => changeScene(e.target.value)}><option value="">No scene yet</option>{scenes.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select>
      </label>
      {sceneId && parameters.length > 0 && <SceneConfigEditor parameters={parameters} value={{ ...defaultsOf(parameters), ...config }} onChange={setConfig} />}
      <button className="th-button th-button--light" disabled={busy}>{busy ? "Saving…" : "Save plan"}</button>
    </form>
  );
}

function PlanSummary({ session }: { session: TherapySession }) {
  const parameters = session.sceneParameters ?? [];
  return (
    <section className="th-panel th-panel--auto" aria-labelledby="plan-title">
      <h2 id="plan-title">Plan and scene</h2>
      {session.goal && <p><strong>Goal:</strong> {session.goal}</p>}
      {parameters.length > 0 && session.sceneConfig && (
        <dl className="th-kv">{parameters.map((p) => <div key={p.key}><dt>{p.label}</dt><dd>{formatValue(p, session.sceneConfig![p.key] ?? p.default)}</dd></div>)}</dl>
      )}
      {session.status === "IN_PROGRESS" && <p className="th-fineprint">Settings are locked during the session. Use “Adjust the scene” to send changes to the VR application.</p>}
    </section>
  );
}

/** Stage names per scene, as the VR app numbers them (see the scene catalog). */
const STAGE_NAMES_BY_SCENE: Record<string, Record<number, string>> = {
  "aquaphobia-poolside": {
    1: "Watch the pool from 5 m", 2: "Walk to 2 m from the edge", 3: "Stand at the edge", 4: "Sit with feet in the water", 5: "Reach in and touch the water",
    6: "Stand in ankle-deep water", 7: "Wade to knee depth", 8: "Wade toward waist depth", 9: "Look into deeper water", 10: "Deep water holding a float", 11: "Therapist-approved challenge",
  },
  "aquaphobia-sea": {
    1: "Watch the sea from the boardwalk", 2: "Walk onto the beach, to 2 m", 3: "Stand at the waterline", 4: "Sit as the waves reach the feet", 5: "Reach in and touch the water",
    6: "Stand in ankle-deep water", 7: "Wade to knee depth", 8: "Wade toward waist depth", 9: "Chest depth by the buoy line", 10: "Deep water holding a float", 11: "Therapist-approved challenge",
  },
  "thalassophobia-deep-sea": {
    1: "Watch the open sea from mid-platform", 2: "Walk toward the edge", 3: "Stand at the edge and look down", 4: "Sit with feet in the water", 5: "Reach in and touch the water",
    6: "First swim step (ankle deep)", 7: "Knee deep on the steps", 8: "Waist deep on the steps", 9: "Landing over deep water", 10: "Float over the deep water", 11: "Therapist-approved challenge",
  },
  "squalophobia-sharks": {
    1: "Pictures of sharks", 2: "Small sharks far away behind glass", 3: "Small sharks close to the glass", 4: "Larger sharks behind glass", 5: "Larger sharks close to the glass",
    6: "Walk through the shark tunnel", 7: "Big sharks over the tunnel", 8: "A fin far out at sea", 9: "Knee-deep, fin far out", 10: "Waist-deep, shark passing at a distance",
  },
};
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
  const end = session.endedAt ? new Date(session.endedAt).getTime() : now;
  const stageSince = lastStage ? at(lastStage) : session.startedAt ? new Date(session.startedAt).getTime() : null;
  const summaries = vrEvents.filter((e) => e.type === "vr.stage.summary");
  const sickness = vrEvents.filter((e) => e.type === "vr.cybersickness.reported").pop();

  // Active exposure: running time minus paused time, from the headset's own state events.
  let active = 0; let runningSince: number | null = null;
  for (const e of vrEvents) {
    if (e.type === "vr.scene.started" || e.type === "vr.scene.resumed") runningSince ??= at(e);
    if ((e.type === "vr.scene.paused" || e.type === "vr.scene.stopped" || e.type === "vr.patient.stop_requested") && runningSince != null) { active += at(e) - runningSince; runningSince = null; }
  }
  if (runningSince != null) active += end - runningSince;
  const activeMin = active / 60000;

  const stageSuds = stage != null ? suds.filter((x) => x.stage === stage) : [];
  const peakInStage = stageSuds.length ? Math.max(...stageSuds.map((x) => x.value)) : null;
  const latest = suds[suds.length - 1] ?? null;
  const habituating = peakInStage != null && latest != null && stageSuds.length >= 2 && latest.stage === stage && latest.value <= peakInStage * 0.5;
  const max = 100;

  return (
    <section className="th-panel th-panel--auto" aria-labelledby="exposure-title" aria-live="polite">
      <div className="th-panel-head"><h2 id="exposure-title">Exposure</h2>{stage != null && <span className="th-tag">Stage {stage}</span>}</div>
      <dl className="th-kv">
        <div><dt>Current stage</dt><dd>{stage != null ? `${stage}. ${STAGE_NAMES[stage] ?? ""}` : "Not reported yet"}</dd></div>
        <div><dt>Time in this stage</dt><dd>{stageSince != null && stage != null ? formatSeconds((end - stageSince) / 1000) : "—"}</dd></div>
        <div><dt>Latest distress (SUDS)</dt><dd>{latest ? `${latest.value} / 100 · ${timeAgo(new Date(latest.at).toISOString())}` : "Not rated yet"}</dd></div>
        <div><dt>Peak in this stage</dt><dd>{peakInStage != null ? `${peakInStage} / 100` : "—"}</dd></div>
        <div><dt>Active exposure</dt><dd>{formatSeconds(active / 1000)} <small className="th-muted">(guide: 10–20 min{activeMin > 20 ? ", now over 20" : activeMin >= 10 ? ", in range" : ""})</small></dd></div>
        <div><dt>Cybersickness</dt><dd>{sickness?.payload?.level ? String(sickness.payload.level) : "No report yet"}</dd></div>
        <div><dt>Heart rate</dt><dd>Unavailable (no sensor connected)</dd></div>
      </dl>
      {suds.length > 0 && (
        <div className="th-suds-chart" role="img" aria-label={`Distress ratings over the session: ${suds.map((x) => x.value).join(", ")}`}>
          <svg viewBox={`0 0 ${Math.max(suds.length - 1, 1) * 24 + 8} 64`} preserveAspectRatio="none" width="100%" height="64">
            <line x1="0" x2="100%" y1={60 - 30 / max * 56} y2={60 - 30 / max * 56} stroke="currentColor" strokeOpacity="0.25" strokeDasharray="3 3" />
            <polyline fill="none" stroke="currentColor" strokeWidth="2" points={suds.map((x, i) => `${4 + i * 24},${60 - x.value / max * 56}`).join(" ")} />
            {suds.map((x, i) => <circle key={i} cx={4 + i * 24} cy={60 - x.value / max * 56} r="3" fill="currentColor"><title>{`${x.value} / 100${x.stage != null ? `, stage ${x.stage}` : ""}`}</title></circle>)}
          </svg>
        </div>
      )}
      {habituating && <Notice kind="info">Distress in this stage has dropped to half its peak or less. This may be habituation; you decide whether to stay or move on.</Notice>}
      {sickness?.payload?.level === "strong" && <Notice kind="error">The patient reported strong discomfort (dizziness or nausea). Consider pausing or ending the session.</Notice>}
      {summaries.length > 0 && (
        <>
          <h3 className="th-subtitle">Stages so far</h3>
          <ol className="th-events">
            {summaries.map((e) => <li key={e.id}><span className="th-event-source is-vr_client">{String(e.payload?.stage ?? "?")}</span><span>{STAGE_NAMES[Number(e.payload?.stage)] ?? "Stage"} · {formatSeconds(Number(e.payload?.seconds ?? 0))}{typeof e.payload?.sudsFirst === "number" ? ` · SUDS ${e.payload.sudsFirst} → ${e.payload.sudsLast ?? "?"} (peak ${e.payload.sudsPeak ?? "?"})` : ""}</span><time dateTime={e.createdAt}>{formatTime(e.createdAt)}</time></li>)}
          </ol>
        </>
      )}
      <p className="th-fineprint">Moving on once distress falls below 30 / 100 is a common rule of thumb but is untested for these VR scenes; the decision stays yours. This module is evidence-informed, not evidence-based. Follow a session with real-life practice when the patient is ready.</p>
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
  const aquatic = WATER_SCENES.has(session.scene?.slug ?? "");
  const body = { anxietyPeak: peak, anxietyAfter: after, notes: notes.trim() || null, nextStep: nextStep || null, summaryShared: share, ...(aquatic ? { realWaterTest: realWater.trim() || null } : {}) };
  const change = session.anxietyBefore != null && after != null ? after - session.anxietyBefore : null;
  return (
    <form className="th-panel th-panel--auto" onSubmit={(e) => { e.preventDefault(); if (completed) onSave(body); else onComplete(body); }} aria-labelledby="results-title">
      <div className="th-panel-head"><h2 id="results-title">{completed ? "Session results" : "Finish the session"}</h2>{change != null && <span className="th-tag">Anxiety {change > 0 ? "+" : ""}{change}</span>}</div>
      <p className="th-muted">Anxiety before: <strong>{session.anxietyBefore ?? "not recorded"}</strong>{session.anxietyBefore != null ? " / 10" : ""}</p>
      <h3 className="th-subtitle">Peak anxiety (0–10)</h3>
      <AnxietyScale label="Peak anxiety" value={peak} onChange={setPeak} />
      <h3 className="th-subtitle">Anxiety at the end (0–10)</h3>
      <AnxietyScale label="Anxiety after the session" value={after} onChange={setAfter} />
      <label className="th-field"><span>Session notes (private)</span><textarea className="th-textarea" rows={4} maxLength={5000} value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Write what you observed…" /></label>
      {aquatic && <label className="th-field"><span>Real-water behavioural test (private, optional)</span><textarea className="th-textarea" rows={3} maxLength={2000} value={realWater} onChange={(e) => setRealWater(e.target.value)} placeholder="If you did one: how close to real water the patient went, how long they stayed, distress 0–100…" /></label>}
      <label className="th-field"><span>Plan for next session</span><select className="th-select" value={nextStep} onChange={(e) => setNextStep(e.target.value)}><option value="">Not decided</option>{NEXT_STEPS.map((n) => <option key={n.value} value={n.value}>{n.label}</option>)}</select></label>
      <label className="th-check-row"><input type="checkbox" checked={share} onChange={(e) => setShare(e.target.checked)} /><span><strong>Share summary with patient</strong><small>Scene, duration and anxiety change. Your notes stay private.</small></span></label>
      <button className="th-button th-button--primary" disabled={busy === "complete" || busy === "patch"}>{completed ? (busy === "patch" ? "Saving…" : "Save results") : busy === "complete" ? "Completing…" : "Complete session"}</button>
    </form>
  );
}

function LiveAdjust({ session, connected, commands, onSent }: { session: TherapySession; connected: boolean; commands: Command[]; onSent: () => void }) {
  const parameters = session.sceneParameters ?? [];
  const current = { ...defaultsOf(parameters), ...(session.sceneConfig ?? {}) };
  const [draft, setDraft] = useState<SceneConfig>(current);
  const [busy, setBusy] = useState(false); const [error, setError] = useState("");
  const configKey = JSON.stringify(session.sceneConfig);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { setDraft({ ...defaultsOf(parameters), ...(session.sceneConfig ?? {}) }); }, [configKey]);
  const changes = Object.fromEntries(Object.entries(draft).filter(([k, v]) => current[k] !== v));
  const count = Object.keys(changes).length;
  async function send() {
    setBusy(true); setError("");
    try { await api(`/sessions/${session.id}/commands`, { body: { changes } }); onSent(); } catch (err) { setError(errorMessage(err)); } finally { setBusy(false); }
  }
  const label = (p: string) => parameters.find((x) => x.key === p)?.label ?? p;
  const fmt = (p: string, v: unknown) => { const def = parameters.find((x) => x.key === p); return def ? formatValue(def, v) : String(v); };
  const STATUS: Record<string, string> = { PROPOSED: "Waiting for your approval", APPROVED: "Waiting for headset", DELIVERED: "Delivered", APPLIED: "Applied", REJECTED: "Rejected", EXPIRED: "Expired" };
  return (
    <section className="th-panel th-panel--auto" aria-labelledby="adjust-title">
      <div className="th-panel-head"><h2 id="adjust-title">Adjust the scene</h2>{!connected && <span className="th-tag">Needs VR connection</span>}</div>
      {!connected && <p className="th-muted">Changes can be sent only while the VR application is connected to this session.</p>}
      <SceneConfigEditor parameters={parameters} value={draft} onChange={setDraft} disabled={!connected || busy} />
      <Notice kind="error">{error}</Notice>
      <button type="button" className="th-button th-button--primary" disabled={!connected || busy || count === 0} onClick={send}>{busy ? "Sending…" : count ? `Send ${count} change${count === 1 ? "" : "s"} to the headset` : "Send changes to the headset"}</button>
      {commands.length > 0 && (
        <ul className="th-command-list">{commands.slice(0, 6).map((c) => (
          <li key={c.id}><span>{c.changes.map((x) => `${label(x.parameter)}: ${fmt(x.parameter, x.previous)} → ${fmt(x.parameter, x.value)}`).join(", ")}</span>
            <span className={`th-command-status is-${c.status.toLowerCase()}`}>{c.status === "FAILED" ? `Failed${c.failureReason ? `: ${c.failureReason}` : ""}` : STATUS[c.status] ?? c.status}</span></li>
        ))}</ul>
      )}
    </section>
  );
}

function AssistantPanel({ sessionId, hasScene }: { sessionId: string; hasScene: boolean }) {
  const status = useApi<{ configured: boolean; provider: string | null }>("/assistant/status");
  const [text, setText] = useState(""); const [busy, setBusy] = useState(false);
  const [messages, setMessages] = useState<{ from: "you" | "system"; text: string }[]>([]);
  const configured = status.data?.configured ?? false;
  async function send(event: FormEvent) {
    event.preventDefault();
    const instruction = text.trim(); if (instruction.length < 3) return;
    setMessages((m) => [...m, { from: "you", text: instruction }]); setText(""); setBusy(true);
    try {
      const r = await api<{ result: { kind: string; message?: string; summary?: string } }>(`/sessions/${sessionId}/assistant`, { body: { instruction } });
      setMessages((m) => [...m, { from: "system", text: r.result.kind === "proposal" ? `Proposed: ${r.result.summary}. Approve it under “Adjust the scene”.` : r.result.message ?? "" }]);
    } catch (err) {
      setMessages((m) => [...m, { from: "system", text: errorMessage(err) }]);
    } finally { setBusy(false); }
  }
  return (
    <section className="th-panel th-panel--auto th-assistant" aria-labelledby="assistant-title">
      <div className="th-panel-head"><h2 id="assistant-title">✦ AI scene assistant</h2><span className="th-tag">{configured ? "You approve every change" : "Coming soon"}</span></div>
      {!configured && <p className="th-muted">The AI assistant isn't connected yet. When it is, it will turn your instructions into scene changes that you review and approve before anything reaches the headset. Until then, no AI responses are shown and nothing is sent.</p>}
      <div className="th-chat" aria-live="polite">
        {messages.length === 0 && <p className="th-fineprint">Examples of instructions it will understand:</p>}
        {messages.length === 0 && <div className="th-chip-row">{EXAMPLES.map((e) => <button key={e} type="button" className="th-chip" onClick={() => setText(e)}>{e}</button>)}</div>}
        {messages.map((m, i) => <p key={i} className={`th-chat-msg is-${m.from}`}>{m.from === "system" && <strong>MindWell: </strong>}{m.text}</p>)}
      </div>
      <form className="th-chat-form" onSubmit={send}>
        <label className="th-sr" htmlFor="assistant-input">Instruction for the AI scene assistant</label>
        <input id="assistant-input" value={text} maxLength={500} onChange={(e) => setText(e.target.value)} placeholder={hasScene ? "Ask the assistant to change the scene…" : "Choose a scene first"} disabled={busy || !hasScene} />
        <button className="th-button th-button--primary th-button--small" disabled={busy || !hasScene || text.trim().length < 3}>{busy ? "…" : "Send"}</button>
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
        if (route === "/therapist/patients") return <Patients user={user} search={search} />;
        if (route === "/therapist/sessions/new") return <NewSession user={user} search={search} />;
        let m = route.match(/^\/therapist\/patients\/requests\/([\w-]{36})$/);
        if (m) return <RequestStatus key={m[1]} user={user} linkId={m[1]!} />;
        m = route.match(/^\/therapist\/patients\/([\w-]{36})$/);
        if (m) return <PatientPage key={m[1]} user={user} patientId={m[1]!} />;
        m = route.match(/^\/therapist\/sessions\/([\w-]{36})$/);
        if (m) return <SessionPage key={m[1]} user={user} sessionId={m[1]!} />;
        return <Shell user={user} tab="none"><div className="th-result"><h1>Page not found</h1><p>This page doesn't exist.</p><Link className="th-button th-button--light" href="/therapist">Back to dashboard</Link></div></Shell>;
      }}
    </RequireRole>
  );
}
