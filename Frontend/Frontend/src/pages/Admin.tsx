import { useEffect, useState } from "react";
import { Link, navigate, usePath } from "../lib/router";
import { API_BASE, api, errorMessage, formatDate, formatDateTime, useApi } from "../lib/api";
import type { SessionUser } from "../lib/api";
import { FeatureFlags } from "../components/Review";
import { LiveSessions, TwoStepForm, TwoStepReset } from "../components/Safety";
import { DataRequests } from "../components/DataRights";
import { LicenseDate, LicenseForm, SuspendForm, answered, licenseBody, licenseState } from "../components/TherapistAccount";
import type { LicenseAnswer } from "../components/TherapistAccount";
import { LanguageChoice } from "../components/LanguageToggle";
import { ChangePasswordForm, Chip, ConfirmDialog, Empty, ErrorState, Heading, Loading, Notice, NotificationsPage, RequireRole, Shell, useSignOut } from "../components/AppShell";
import { tr } from "../lib/i18n";
import "../styles/clinical.css";

type Status = "PENDING_REVIEW" | "APPROVED" | "REJECTED" | "INCOMPLETE";
const STATUS_LABEL: Record<Status, string> = { PENDING_REVIEW: "Waiting for review", APPROVED: "Approved", REJECTED: "Needs changes", INCOMPLETE: "Not submitted" };
type Row = { userId: string; name: string; email: string; professionalTitle: string | null; specialization: string | null; verificationStatus: Status; submittedAt: string | null; accountStatus: string; licenseExpiresAt: string | null; licenseCheckedAt: string | null };
type Detail = {
  therapist: {
    professionalTitle: string | null; specialization: string | null; licenseNumber: string | null; bio: string | null; clinicAddress: string | null; gender: string | null;
    dateOfBirth: string | null; hasVrHeadset: boolean | null; verificationStatus: Status; submittedAt: string | null;
    licenseExpiresAt: string | null; licenseCheckedAt: string | null; supervisorName: string | null; supervisorLicenseNumber: string | null;
    user: { firstName: string; lastName: string; email: string; phone: string | null; createdAt: string; accountStatus: string };
    documents: { id: string; documentType: string; fileName: string; sizeBytes: number | null; uploadedAt: string }[];
    reviews: { decision: string; rejectionReason: string | null; reviewedAt: string; submissionNumber: number }[];
  };
};

function Queue({ user, search }: { user: SessionUser; search: URLSearchParams }) {
  const status = (["PENDING_REVIEW", "APPROVED", "REJECTED", "INCOMPLETE"] as const).find((s) => s === search.get("status")) ?? "PENDING_REVIEW";
  const { data, error, loading, reload } = useApi<{ therapists: Row[] }>(`/admin/therapists?status=${status}`);
  return (
    <Shell user={user} tab="review">
      <div className="th-narrow th-narrow--wide">
        <Heading kicker={tr("ADMINISTRATION")} title={tr("Therapist verification")}>{tr("Check each therapist's license and documents before they can work with patients.")}</Heading>
        <div className="th-chip-row" role="group" aria-label={tr("Filter by status")}>
          {(Object.keys(STATUS_LABEL) as Status[]).map((s) => <Chip key={s} active={s === status} onClick={() => navigate(`/admin?status=${s}`)}>{tr(STATUS_LABEL[s])}</Chip>)}
        </div>
        {loading && <Loading />}
        {error && <ErrorState error={error} onRetry={reload} />}
        {data && data.therapists.length === 0 && <Empty>{tr("No therapists in this list.")}</Empty>}
        {data && data.therapists.length > 0 && (
          <section className="th-panel th-panel--auto"><ul className="th-rows">
            {data.therapists.map((t) => (
              <li key={t.userId}><Link className="th-row th-row--link" href={`/admin/therapists/${t.userId}`}>
                <div><strong>{t.name}</strong><span>{[t.professionalTitle, t.specialization].filter(Boolean).join(" · ") || t.email}{t.submittedAt ? tr(" · submitted {0}", [formatDate(t.submittedAt)]) : ""}{t.verificationStatus === "APPROVED" ? ` · ${tr("License:")} ${licenseState(t)}` : ""}</span></div>
                {t.accountStatus === "SUSPENDED" && <span className="th-tag">{tr("Suspended")}</span>}
                <span className="th-chip">{tr("Open")}</span>
              </Link></li>
            ))}
          </ul></section>
        )}
      </div>
    </Shell>
  );
}

function Review({ user, userId }: { user: SessionUser; userId: string }) {
  const { data, error, loading, reload } = useApi<Detail>(`/admin/therapists/${userId}`);
  const [reason, setReason] = useState(""); const [busy, setBusy] = useState(""); const [message, setMessage] = useState<{ kind: "error" | "success"; text: string } | null>(null);
  const [license, setLicense] = useState<LicenseAnswer>({ day: "", none: false });
  const t = data?.therapist;
  async function decide(decision: "APPROVED" | "REJECTED") {
    setBusy(decision); setMessage(null);
    try { await api(`/admin/therapists/${userId}/review`, { body: { decision, ...(decision === "APPROVED" ? licenseBody(license) : {}), ...(reason.trim() ? { reason: reason.trim() } : {}) } }); setMessage({ kind: "success", text: decision === "APPROVED" ? tr("Therapist approved. They were notified.") : tr("Changes requested. The therapist was notified.") }); setReason(""); await reload(); }
    catch (err) { setMessage({ kind: "error", text: errorMessage(err) }); } finally { setBusy(""); }
  }
  return (
    <Shell user={user} tab="review" back="/admin">
      <div className="th-narrow th-narrow--wide">
        {loading && <Loading />}
        {error && <ErrorState error={error} onRetry={reload} />}
        {t && (
          <>
            <Heading kicker={tr("VERIFICATION REVIEW")} title={`${t.user.firstName} ${t.user.lastName}`} actions={<><span className="th-tag">{tr(STATUS_LABEL[t.verificationStatus])}</span>{t.user.accountStatus === "SUSPENDED" && <span className="th-tag">{tr("Suspended")}</span>}</>} />
            <dl className="th-card th-details">
              <div><dt>{tr("EMAIL")}</dt><dd className="th-break">{t.user.email}</dd></div>
              <div><dt>{tr("PROFESSIONAL TITLE")}</dt><dd>{t.professionalTitle ?? "—"}</dd></div>
              <div><dt>{tr("SPECIALIZATION")}</dt><dd>{t.specialization ?? "—"}</dd></div>
              <div><dt>{tr("LICENSE NUMBER")}</dt><dd>{t.licenseNumber ?? "—"}</dd></div>
              <div><dt>{tr("LICENSE VALID UNTIL")}</dt><dd>{t.licenseCheckedAt || !t.licenseExpiresAt ? licenseState(t) : tr("{0} (entered by the therapist, not checked)", [formatDate(t.licenseExpiresAt)])}</dd></div>
              <div><dt>{tr("SUPERVISOR")}</dt><dd>{[t.supervisorName, t.supervisorLicenseNumber].filter(Boolean).join(" · ") || "—"}</dd></div>
              <div><dt>{tr("CLINIC")}</dt><dd>{t.clinicAddress ?? "—"}</dd></div>
              <div><dt>{tr("REGISTERED")}</dt><dd>{formatDate(t.user.createdAt)}{t.submittedAt ? tr(" · submitted {0}", [formatDateTime(t.submittedAt)]) : ""}</dd></div>
            </dl>
            <section className="th-card">
              <h2 className="th-section-label">{tr("DOCUMENTS")}</h2>
              {t.documents.length === 0 && <p className="th-muted">{tr("No documents uploaded.")}</p>}
              <ul className="th-doc-list">{t.documents.map((d) => (
                <li key={d.id}><div><strong>{tr(d.documentType.replace(/_/g, " ").toLowerCase().replace(/^\w/, (c) => c.toUpperCase()))}</strong><span>{d.fileName} · {formatDate(d.uploadedAt)}</span></div>
                  <a className="th-chip" href={`${API_BASE}/api/therapist/documents/${d.id}/file`} target="_blank" rel="noreferrer">{tr("View")}</a></li>
              ))}</ul>
            </section>
            {t.reviews.length > 0 && (
              <section className="th-card"><h2 className="th-section-label">{tr("PREVIOUS REVIEWS")}</h2>
                <ul className="th-doc-list">{t.reviews.map((r) => <li key={r.submissionNumber}><div><strong>{r.decision === "APPROVED" ? tr("Approved") : tr("Changes requested")}</strong><span>{formatDateTime(r.reviewedAt)}{r.rejectionReason ? ` · ${r.rejectionReason}` : ""}</span></div></li>)}</ul>
              </section>
            )}
            {message && <Notice kind={message.kind}>{message.text}</Notice>}
            {t.verificationStatus === "PENDING_REVIEW" && (
              <section className="th-panel th-panel--auto">
                <h2>{tr("Decision")}</h2>
                <p className="th-fineprint">{tr("Check that the license is a license to practise, that name and number match, and that a therapist who needs supervision named a supervisor.")}</p>
                <LicenseDate value={license} onChange={setLicense} />
                <label className="th-field"><span>{tr("Note for the therapist (required when requesting changes)")}</span><textarea className="th-textarea" rows={3} maxLength={1000} value={reason} onChange={(e) => setReason(e.target.value)} placeholder={tr("e.g. The license document is unreadable. Please upload a clearer scan.")} /></label>
                <div className="th-actions">
                  <button type="button" className="th-button th-button--primary th-button--small" disabled={Boolean(busy) || !answered(license)} onClick={() => decide("APPROVED")}>{busy === "APPROVED" ? tr("Approving…") : tr("Approve")}</button>
                  <button type="button" className="th-button th-button--outline th-button--small" disabled={Boolean(busy) || reason.trim().length < 5} onClick={() => decide("REJECTED")}>{busy === "REJECTED" ? tr("Sending…") : tr("Request changes")}</button>
                </div>
              </section>
            )}
            {t.verificationStatus === "APPROVED" && <LicenseForm userId={userId} onDone={() => reload()} />}
            {["ACTIVE", "SUSPENDED"].includes(t.user.accountStatus) && <SuspendForm userId={userId} suspended={t.user.accountStatus === "SUSPENDED"} onDone={() => reload()} />}
          </>
        )}
      </div>
    </Shell>
  );
}

type ContactMessage = { id: string; name: string; email: string; topic: string | null; message: string; createdAt: string };

function Messages({ user }: { user: SessionUser }) {
  const { data, error, loading, reload } = useApi<{ messages: ContactMessage[] }>("/admin/contact-messages");
  return (
    <Shell user={user} tab="messages">
      <div className="th-narrow th-narrow--wide">
        <Heading kicker={tr("ADMINISTRATION")} title={tr("Contact messages")}>{tr("Messages sent from the Support page.")}</Heading>
        {loading && <Loading />}
        {error && <ErrorState error={error} onRetry={reload} />}
        {data && data.messages.length === 0 && <Empty>{tr("No messages yet.")}</Empty>}
        <ul className="th-stack">{data?.messages.map((m) => (
          <li key={m.id} className="th-card"><div className="th-appointment-head"><h2>{m.name}</h2><span className="th-notification-time">{formatDateTime(m.createdAt)}</span></div>
            <p className="th-muted"><a href={`mailto:${m.email}`}>{m.email}</a>{m.topic ? ` · ${tr(m.topic)}` : ""}</p><p className="th-message-text">{m.message}</p></li>
        ))}</ul>
      </div>
    </Shell>
  );
}

/* ---------- audit trail and data retention ---------- */

type AuditEntry = { id: string; actorRole: string | null; actorName: string | null; action: string; entityType: string; patientCode: string | null; ip: string | null; createdAt: string; hasReason: boolean };
const AUDIT_GROUPS: { id: string; label: string }[] = [
  { id: "", label: "Everything" }, { id: "auth", label: "Sign-in" }, { id: "patient", label: "Records opened" }, { id: "session", label: "Sessions" }, { id: "consent", label: "Consent" }, { id: "safety", label: "Safety review" }, { id: "crisis", label: "Help shown" }, { id: "flag", label: "Features" }, { id: "telemetry", label: "Headset data" }, { id: "gate", label: "Level criteria" },
  { id: "recommendation", label: "Recommendations" }, { id: "suggestion", label: "Scene suggestions" }, { id: "command", label: "Scene changes" }, { id: "report", label: "Reports" }, { id: "homework", label: "Homework" }, { id: "access", label: "Access" }, { id: "verification", label: "Verification" }, { id: "account", label: "Suspensions" }, { id: "data", label: "Data requests" },
];
const AUDIT_ACTION: Record<string, string> = {
  "account.suspended": "Suspended a therapist", "account.reinstated": "Lifted a suspension", "verification.license_renewed": "Uploaded a new license", "verification.license_checked": "Checked a license", "session.access_ended": "Ended a session with the access",
  "data.requested": "Request about a patient's data", "data.cancelled": "Took back a request about data", "data.completed": "Carried out a request about data", "data.refused": "Refused a request about data", "data.exported": "Took a copy of their data", "data.erased": "Deleted a patient's data",
  "access.requested": "Asked for access to a patient", "access.granted": "Gave a therapist access", "access.denied": "Refused an access request", "access.ended": "Ended access to a patient", "access.revoked": "Removed a therapist's access",
  "auth.login": "Signed in", "auth.login_failed": "Failed sign-in", "auth.logout": "Signed out", "auth.password_changed": "Changed the password", "auth.password_reset": "Reset the password", "auth.registered": "Created an account", "auth.second_step_failed": "Wrong second-step code", "auth.two_factor_on": "Turned on two-step sign-in", "auth.two_factor_off": "Turned off two-step sign-in", "auth.recovery_codes_renewed": "Created new recovery codes", "auth.two_factor_reset": "Reset somebody's two-step sign-in",
  "command.proposed": "Assistant proposed a scene change", "command.sent": "Sent a scene change to the headset", "command.approved": "Approved the assistant's scene change", "command.modified": "Adjusted and approved the assistant's scene change", "command.rejected": "Rejected the assistant's scene change",
  "document.viewed": "Opened a verification document", "feedback.given": "Gave session feedback", "fear_profile.saved": "Saved a fear profile", "suggestion.accepted": "Used a suggested scene", "suggestion.other_scene": "Chose a scene that wasn't suggested", "suggestion.rejected": "Rejected a suggested scene", "gate.overridden": "Overrode level criteria", "gate.rule_changed": "Changed level criteria",
  "homework.assigned": "Assigned homework", "homework.updated": "Edited homework", "homework.cancelled": "Cancelled homework", "homework.started": "Started homework", "homework.completed": "Completed homework",
  "patient.viewed": "Opened a patient record", "progress.viewed": "Opened a patient's progress", "profile.updated": "Updated their profile", "recommendation.created": "Requested a recommendation", "recommendation.approved": "Approved a recommendation", "recommendation.modified": "Changed and approved a recommendation", "recommendation.rejected": "Rejected a recommendation", "recommendation.applied": "Used an approved plan in a session",
  "report.drafted": "Drafted a report", "report.edited": "Edited a report", "report.viewed": "Opened a report", "report.approved": "Approved a report", "retention.run": "Ran the retention policy",
  "session.created": "Created a session", "session.updated": "Updated a session", "session.started": "Started a session", "session.completed": "Completed a session", "session.cancelled": "Cancelled a session", "session.killed": "Used the emergency stop", "consent.withdrawn": "Withdrew consent", "consent.given": "Agreed to the terms and privacy policy", "vr.key_revoked": "Blocked a headset", "session.replayed": "Opened a session replay",
  "safety.flagged": "Flagged a session for review", "safety.reviewed": "Looked at a flagged session", "crisis.help_shown": "Showed where to get help", "crisis.help_closed": "Closed the help card", "flag.changed": "Switched a feature on or off",
  "telemetry.viewed": "Opened headset data", "verification.submitted": "Submitted a profile for verification", "verification.approved": "Approved a therapist", "verification.rejected": "Asked a therapist for changes", "vr.pairing_code_issued": "Created a pairing code", "vr.connected": "Headset connected", "vr.disconnected": "Headset disconnected",
};
const ROLE: Record<string, string> = { THERAPIST: "Therapist", PATIENT: "Patient", ADMIN: "Admin", VR_CLIENT: "VR application", SYSTEM: "System" };

function Audit({ user, search }: { user: SessionUser; search: URLSearchParams }) {
  const group = AUDIT_GROUPS.find((g) => g.id === search.get("group"))?.id ?? "";
  const query = group ? `group=${group}` : "";
  const { data, error, loading, reload } = useApi<{ entries: AuditEntry[]; nextBefore: string | null }>(`/admin/audit?${query}`);
  const [older, setOlder] = useState<{ entries: AuditEntry[]; nextBefore: string | null }>({ entries: [], nextBefore: null });
  const [busy, setBusy] = useState(false); const [moreError, setMoreError] = useState("");
  useEffect(() => { setOlder({ entries: [], nextBefore: data?.nextBefore ?? null }); }, [data]);
  async function more() {
    setBusy(true); setMoreError("");
    try { const r = await api<{ entries: AuditEntry[]; nextBefore: string | null }>(`/admin/audit?${query}&before=${encodeURIComponent(older.nextBefore!)}`); setOlder({ entries: [...older.entries, ...r.entries], nextBefore: r.nextBefore }); }
    catch (err) { setMoreError(errorMessage(err)); } finally { setBusy(false); }
  }
  const entries = [...(data?.entries ?? []), ...older.entries];
  return (
    <Shell user={user} tab="audit">
      <div className="th-wide">
        <Heading kicker={tr("ADMINISTRATION")} title={tr("Audit and retention")}>{tr("Who did what, and when. Entries can't be edited. Clinical content and reasons are never shown here: patients appear by code only.")}</Heading>
        <Retention />
        <div className="th-chip-row" role="group" aria-label={tr("Filter by type")}>{AUDIT_GROUPS.map((g) => <Chip key={g.id} active={g.id === group} onClick={() => navigate(g.id ? `/admin/audit?group=${g.id}` : "/admin/audit")}>{tr(g.label)}</Chip>)}</div>
        {loading && <Loading />}
        {error && <ErrorState error={error} onRetry={reload} />}
        {data && entries.length === 0 && <Empty>{tr("No entries.")}</Empty>}
        {entries.length > 0 && <section className="th-panel th-panel--auto"><div className="cl-scroll"><table className="cl-table cl-audit">
          <thead><tr><th scope="col">{tr("When")}</th><th scope="col">{tr("Who")}</th><th scope="col">{tr("Action")}</th><th scope="col">{tr("Patient")}</th><th scope="col">{tr("Address")}</th></tr></thead>
          <tbody>{entries.map((e) => <tr key={e.id}><td>{formatDateTime(e.createdAt)}</td><td>{e.actorName ?? tr(ROLE[e.actorRole ?? ""] ?? "System")}{e.actorName && e.actorRole && <small>{tr(ROLE[e.actorRole] ?? e.actorRole)}</small>}</td><td>{tr(AUDIT_ACTION[e.action] ?? e.action)}{e.hasReason && <small>{tr("Reason recorded")}</small>}</td><td dir="ltr">{e.patientCode ? `#${e.patientCode}` : "—"}</td><td dir="ltr">{e.ip ?? "—"}</td></tr>)}</tbody>
        </table></div>
        <Notice kind="error">{moreError}</Notice>
        {older.nextBefore && <button type="button" className="th-button th-button--outline th-button--small" disabled={busy} onClick={more}>{busy ? tr("Loading…") : tr("Show older entries")}</button>}</section>}
      </div>
    </Shell>
  );
}

type RetentionData = { policy: { telemetryDays: number; notificationDays: number; auditDays: number; tokenDays: number }; runs: { id: string; deleted: Record<string, number>; createdAt: string }[] };
function Retention() {
  const { data, error, loading, reload } = useApi<RetentionData>("/admin/retention");
  const [asking, setAsking] = useState(false); const [busy, setBusy] = useState(false); const [message, setMessage] = useState<{ kind: "error" | "success"; text: string } | null>(null);
  async function run() {
    setBusy(true); setMessage(null);
    try { await api("/admin/retention/run", { method: "POST" }); setMessage({ kind: "success", text: tr("The retention policy was applied.") }); await reload(); }
    catch (err) { setMessage({ kind: "error", text: errorMessage(err) }); } finally { setBusy(false); setAsking(false); }
  }
  const last = data?.runs[0];
  return (
    <section className="th-panel th-panel--auto" aria-labelledby="retention-title">
      <div className="th-panel-head"><h2 id="retention-title">{tr("Data retention")}</h2>{last && <span className="th-tag">{tr("Last run {0}", [formatDateTime(last.createdAt)])}</span>}</div>
      {loading && <Loading />}
      {error && <ErrorState error={error} onRetry={reload} />}
      {data && <>
        <dl className="th-kv">
          <div><dt>{tr("Detailed headset data")}</dt><dd>{tr("{0} days", [data.policy.telemetryDays])}</dd></div><div><dt>{tr("Notifications")}</dt><dd>{tr("{0} days", [data.policy.notificationDays])}</dd></div>
          <div><dt>{tr("Audit entries")}</dt><dd>{tr("{0} days", [data.policy.auditDays])}</dd></div><div><dt>{tr("Expired sign-in and pairing codes")}</dt><dd>{tr("{0} days", [data.policy.tokenDays])}</dd></div>
        </dl>
        {last && <p className="th-muted">{tr("Last run deleted: {0} headset events, {1} notifications, {2} codes, {3} audit entries.", [last.deleted.telemetryEvents ?? 0, last.deleted.notifications ?? 0, last.deleted.tokens ?? 0, last.deleted.auditEntries ?? 0])}</p>}
        <p className="th-fineprint">{tr("This runs once a day on its own. Session results, reports and homework are kept. The periods are set on the server.")}</p>
        {message && <Notice kind={message.kind}>{message.text}</Notice>}
        <button type="button" className="th-button th-button--outline th-button--small" onClick={() => setAsking(true)}>{tr("Run now")}</button>
      </>}
      {asking && data && <ConfirmDialog title={tr("Apply the retention policy now?")} confirmLabel={tr("Delete expired data")} busy={busy} onCancel={() => setAsking(false)} onConfirm={run}>{tr("Data older than these periods will be deleted for good. This can't be undone.")}</ConfirmDialog>}
    </section>
  );
}

function AdminSettings({ user }: { user: SessionUser }) {
  const signOut = useSignOut();
  return (
    <Shell user={user} tab="settings">
      <div className="th-narrow th-narrow--wide">
        <Heading kicker={tr("ADMINISTRATION")} title={tr("Settings")} />
        <section className="th-card cl-language"><h2 className="th-section-label">{tr("LANGUAGE")}</h2><LanguageChoice /></section>
        <TwoStepForm user={user} />
        <TwoStepReset />
        <ChangePasswordForm />
        <button type="button" className="th-button th-button--outline" onClick={signOut.run} disabled={signOut.busy}>{signOut.busy ? tr("Signing out…") : tr("Sign out")}</button>
      </div>
    </Shell>
  );
}

export default function Admin() {
  const location = usePath();
  const [path = "", query = ""] = location.split("?");
  const route = path.replace(/\/+$/, "");
  useEffect(() => { window.scrollTo(0, 0); }, [route]);
  return (
    <RequireRole role="ADMIN">
      {(user) => {
        if (route === "/admin") return <Queue user={user} search={new URLSearchParams(query)} />;
        if (route === "/admin/features") return <FeatureFlags user={user} />;
        if (route === "/admin/live") return <LiveSessions user={user} />;
        if (route === "/admin/requests") return <DataRequests user={user} search={new URLSearchParams(query)} />;
        if (route === "/admin/messages") return <Messages user={user} />;
        if (route === "/admin/audit") return <Audit user={user} search={new URLSearchParams(query)} />;
        if (route === "/admin/settings") return <AdminSettings user={user} />;
        if (route === "/admin/notifications") return <NotificationsPage user={user} />;
        const m = route.match(/^\/admin\/therapists\/([\w-]{36})$/);
        if (m) return <Review key={m[1]} user={user} userId={m[1]!} />;
        return <Shell user={user}><div className="th-result"><h1>{tr("Page not found")}</h1><Link className="th-button th-button--light" href="/admin">{tr("Back")}</Link></div></Shell>;
      }}
    </RequireRole>
  );
}
