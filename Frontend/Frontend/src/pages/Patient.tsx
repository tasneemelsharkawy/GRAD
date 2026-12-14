import { useEffect, useState } from "react";
import type { FormEvent } from "react";
import { Link, navigate, usePath } from "../lib/router";
import { api, errorMessage, formatDate, formatDateTime, useApi } from "../lib/api";
import type { SessionUser, TherapySession } from "../lib/api";
import { useAuth } from "../lib/auth";
import { ChangePasswordForm, Chip, ConfirmDialog, Empty, ErrorState, Heading, Loading, Notice, NotificationsPage, RequireRole, SessionStatusBadge, Shell, refreshUnread, useSignOut } from "../components/AppShell";
import { BellIcon, CheckIcon, CloseIcon, GlobeIcon, HelpIcon, PatientsIcon, PersonIcon, SignOutIcon } from "../components/TherapistIcons";
import { SettingsRow } from "./Therapist";

type TherapistLink = { linkId: string; status: "PENDING" | "ACTIVE"; requestedAt: string; respondedAt: string | null; therapist: { id: string; name: string; professionalTitle: string | null; specialization: string | null; clinicAddress: string | null; verified: boolean } };
type PatientDashboard = {
  patientCode: string | null; pendingRequests: number; activeTherapists: number; upcoming: TherapySession[]; recent: TherapySession[];
  progress: { completedSessions: number; sharedSummaries: number; latestAnxietyChange: number | null; trend: { date: string; before: number; after: number }[] };
};

function CopyCode({ code }: { code: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <button type="button" className="th-chip" onClick={() => navigator.clipboard?.writeText(code).then(() => { setCopied(true); setTimeout(() => setCopied(false), 2000); }).catch(() => {})}>
      {copied ? "Copied" : "Copy code"}
    </button>
  );
}

function SessionList({ sessions }: { sessions: TherapySession[] }) {
  return (
    <ul className="th-rows">
      {sessions.map((s) => (
        <li key={s.id}><Link className="th-row th-row--link" href={`/patient/sessions/${s.id}`}>
          <div><strong>{formatDateTime(s.scheduledAt)}</strong><span>With {s.therapist.name}{s.scene ? ` · ${s.scene.name}` : ""} · {s.plannedMinutes} min</span></div>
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
        <Heading kicker="PATIENT DASHBOARD" title={`Welcome, ${user.firstName}`}>Your sessions are planned and guided by your therapist. MindWell doesn't diagnose or treat on its own.</Heading>
        {loading && <Loading />}
        {error && <ErrorState error={error} onRetry={reload} />}
        {data && (
          <>
            {data.pendingRequests > 0 && (
              <div className="th-banner th-banner--info" role="status"><BellIcon /><p><strong>{data.pendingRequests === 1 ? "A therapist" : `${data.pendingRequests} therapists`} asked to access your data.</strong> <Link href="/patient/therapists">Review the request</Link></p></div>
            )}
            <div className="th-columns">
              <div className="th-stack-col">
                <section className="th-panel th-panel--auto" aria-labelledby="upcoming-title">
                  <div className="th-panel-head"><h2 id="upcoming-title">Upcoming sessions</h2><Link className="th-chip" href="/patient/sessions">All sessions</Link></div>
                  {data.upcoming.length === 0 && <p className="th-empty">No upcoming sessions. Your therapist schedules sessions with you.</p>}
                  <SessionList sessions={data.upcoming} />
                </section>
                <section className="th-panel th-panel--auto" aria-labelledby="progress-title">
                  <h2 id="progress-title">Your progress</h2>
                  <dl className="th-stats th-stats--inline">
                    <div><dt>COMPLETED SESSIONS</dt><dd>{data.progress.completedSessions}</dd></div>
                    <div><dt>LATEST ANXIETY CHANGE</dt><dd>{change == null ? "—" : `${change > 0 ? "+" : ""}${change}`}</dd></div>
                  </dl>
                  {data.progress.trend.length > 0 ? (
                    <ul className="th-trend">{data.progress.trend.map((t, i) => (
                      <li key={i}><span>{formatDate(t.date)}</span><span className="th-trend-bar" aria-label={`Before ${t.before}, after ${t.after}`}><i style={{ width: `${t.before * 10}%` }} className="is-before" /><i style={{ width: `${t.after * 10}%` }} className="is-after" /></span><strong>{t.before} → {t.after}</strong></li>
                    ))}</ul>
                  ) : <p className="th-muted">Your anxiety before and after each session (0–10) appears here when your therapist shares a session summary.</p>}
                </section>
              </div>
              <div className="th-stack-col">
                <section className="th-panel th-panel--auto" aria-labelledby="code-title">
                  <h2 id="code-title">Your patient code</h2>
                  <p className="th-code-large">{data.patientCode}</p>
                  <p className="th-muted">Give this code to your therapist so they can send you an access request. You decide whether to accept it.</p>
                  {data.patientCode && <CopyCode code={data.patientCode} />}
                </section>
                <section className="th-panel th-panel--auto" aria-labelledby="therapists-title">
                  <div className="th-panel-head"><h2 id="therapists-title">Your therapists</h2><Link className="th-chip" href="/patient/therapists">Manage</Link></div>
                  <p className="th-muted">{data.activeTherapists ? `${data.activeTherapists} therapist${data.activeTherapists === 1 ? " has" : "s have"} access to your MindWell data.` : "No therapist has access to your data yet."}</p>
                </section>
                {data.recent.length > 0 && (
                  <section className="th-panel th-panel--auto" aria-labelledby="recent-title">
                    <h2 id="recent-title">Recent sessions</h2>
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
        <Heading kicker="SESSIONS" title="Your sessions">Sessions your therapist planned with you.</Heading>
        <div className="th-chip-row" role="group" aria-label="Show sessions">
          <Chip active={view === "upcoming"} onClick={() => navigate("/patient/sessions")}>Upcoming</Chip>
          <Chip active={view === "past"} onClick={() => navigate("/patient/sessions?view=past")}>History</Chip>
          <Chip active={view === "cancelled"} onClick={() => navigate("/patient/sessions?view=cancelled")}>Cancelled</Chip>
        </div>
        {loading && <Loading />}
        {error && <ErrorState error={error} onRetry={reload} />}
        {data && data.sessions.length === 0 && <Empty>{view === "upcoming" ? "No upcoming sessions." : view === "past" ? "No completed sessions yet." : "No cancelled sessions."}</Empty>}
        {data && data.sessions.length > 0 && <section className="th-panel th-panel--auto"><SessionList sessions={data.sessions} /></section>}
      </div>
    </Shell>
  );
}

function SessionDetail({ user, sessionId }: { user: SessionUser; sessionId: string }) {
  const { data, error, loading, reload, setData } = useApi<{ session: TherapySession }>(`/sessions/${sessionId}`);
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
            <Heading kicker={s.status === "COMPLETED" ? "SESSION SUMMARY" : "APPOINTMENT DETAILS"} title={s.status === "COMPLETED" ? "Session complete" : formatDateTime(s.scheduledAt)} actions={<SessionStatusBadge status={s.status} />} />
            <dl className="th-card th-details">
              <div><dt>DATE AND TIME</dt><dd>{formatDateTime(s.scheduledAt)}</dd></div>
              <div><dt>THERAPIST</dt><dd>{s.therapist.name}{s.therapist.professionalTitle ? ` · ${s.therapist.professionalTitle}` : ""}</dd></div>
              <div><dt>EXPERIENCE</dt><dd>{s.scene ? `${s.scene.name} (VR)` : "To be decided by your therapist"}</dd></div>
              <div><dt>PLANNED LENGTH</dt><dd>{s.plannedMinutes} min</dd></div>
              {s.status === "CANCELLED" && <div><dt>CANCELLED</dt><dd>{s.cancelReason ?? "Cancelled"}</dd></div>}
            </dl>
            {s.status === "COMPLETED" && (summary ? (
              <section className="th-card">
                <h2 className="th-section-label">HOW IT WENT</h2>
                <dl className="th-stats th-stats--inline">
                  <div><dt>DURATION</dt><dd>{summary.durationMinutes != null ? `${summary.durationMinutes} min` : "—"}</dd></div>
                  <div><dt>ANXIETY BEFORE</dt><dd>{summary.anxietyBefore ?? "—"}<small>/10</small></dd></div>
                  <div><dt>ANXIETY AFTER</dt><dd>{summary.anxietyAfter ?? "—"}<small>/10</small></dd></div>
                </dl>
                {change != null && <p className="th-muted">{change < 0 ? `Your anxiety went down by ${-change} during this session.` : change === 0 ? "Your anxiety stayed the same." : `Your anxiety went up by ${change}. Your therapist will talk with you about it.`}</p>}
              </section>
            ) : <Notice kind="info">Your therapist hasn't shared a summary of this session.</Notice>)}
            {s.status === "SCHEDULED" && (
              <>
                <p className="th-fineprint">To reschedule, contact your therapist. During a VR session you can stop at any time.</p>
                <Notice kind="error">{actionError}</Notice>
                <button type="button" className="th-button th-button--outline" onClick={() => setConfirming(true)}>Cancel session</button>
              </>
            )}
            <Link className="th-button th-button--light" href="/patient">Back to dashboard <span aria-hidden="true">→</span></Link>
          </>
        )}
      </div>
      {confirming && (
        <ConfirmDialog title="Cancel this session?" confirmLabel="Yes, cancel" busy={busy} onCancel={() => setConfirming(false)} onConfirm={cancel}>
          <p>Your therapist will be notified.</p>
          <label className="th-field"><span>Reason (optional)</span><input value={reason} maxLength={300} onChange={(e) => setReason(e.target.value)} /></label>
        </ConfirmDialog>
      )}
    </Shell>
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
          <span className="th-kicker">PATIENT PRIVACY</span>
          <h1>{result.accepted ? "Request accepted" : "Request denied"}</h1>
          <p>{result.accepted ? `You accepted Dr. ${result.name}'s request. They can now see your sessions with them and plan new ones.` : `Dr. ${result.name} won't get access to your data.`}</p>
          <button type="button" className="th-button th-button--light" onClick={() => setResult(null)}>Back to therapists</button>
        </div>
      </Shell>
    );
  }
  return (
    <Shell user={user} tab="therapists">
      <div className="th-narrow th-narrow--wide">
        <Heading kicker="PATIENT PRIVACY" title="Your therapists">You choose which therapists can see your MindWell data. You can remove access at any time.</Heading>
        {loading && <Loading />}
        {error && <ErrorState error={error} onRetry={reload} />}
        <Notice kind="error">{actionError}</Notice>
        {pending.map((link) => (
          <section key={link.linkId} className="th-card th-request-card" aria-label={`Access request from ${link.therapist.name}`}>
            <span className="th-kicker">ACCESS REQUEST</span>
            <h2>Dr. {link.therapist.name}</h2>
            <p className="th-muted">{[link.therapist.professionalTitle, link.therapist.specialization].filter(Boolean).join(" · ")}{link.therapist.verified ? " · Verified therapist" : ""}</p>
            <p>This therapist wants to access your data: your name, your sessions with them, and your profile details if you choose to share them.</p>
            <div className="th-actions">
              <button type="button" className="th-button th-button--primary th-button--small" disabled={busy === link.linkId} onClick={() => respond(link, true)}>Accept</button>
              <button type="button" className="th-button th-button--outline th-button--small" disabled={busy === link.linkId} onClick={() => respond(link, false)}>Deny</button>
            </div>
          </section>
        ))}
        {data && active.length === 0 && pending.length === 0 && <Empty>No therapists yet. Share your patient code with your therapist so they can send you a request.</Empty>}
        {active.length > 0 && <h2 className="th-section-label">WITH ACCESS</h2>}
        <ul className="th-stack">
          {active.map((link) => (
            <li key={link.linkId} className="th-card">
              <div className="th-appointment-head"><h2>Dr. {link.therapist.name}</h2>{link.therapist.verified && <span className="th-tag is-ok">Verified</span>}</div>
              <p className="th-muted">{[link.therapist.professionalTitle, link.therapist.specialization].filter(Boolean).join(" · ") || "Therapist"}</p>
              {link.therapist.clinicAddress && <p className="th-muted">{link.therapist.clinicAddress}</p>}
              <p className="th-fineprint">Access since {link.respondedAt ? formatDate(link.respondedAt) : "—"}</p>
              <button type="button" className="th-text-button th-danger-link" onClick={() => setRemoving(link)}>Remove access</button>
            </li>
          ))}
        </ul>
      </div>
      {removing && (
        <ConfirmDialog title="Remove this therapist's access?" confirmLabel="Remove access" busy={busy === "remove"} onCancel={() => setRemoving(null)} onConfirm={remove}>
          Dr. {removing.therapist.name} will no longer see your data, and your upcoming sessions with them will be cancelled.
        </ConfirmDialog>
      )}
    </Shell>
  );
}

/* ---------------------------------------------------------------- profile & settings */

type PatientProfile = { user: { email: string; firstName: string; lastName: string; phone: string | null }; patient: { patientCode: string; gender: string | null; dateOfBirth: string | null; supportPreferences: string[]; shareDataWithTherapist: boolean } };

function Profile({ user }: { user: SessionUser }) {
  const { refresh } = useAuth();
  const { data, error, loading, reload } = useApi<PatientProfile>("/profile");
  const [form, setForm] = useState({ firstName: "", lastName: "", phone: "", gender: "", dateOfBirth: "", supportPreferences: [] as string[], shareDataWithTherapist: false });
  const [busy, setBusy] = useState(false); const [message, setMessage] = useState<{ kind: "error" | "success"; text: string } | null>(null);
  useEffect(() => {
    if (data) setForm({ firstName: data.user.firstName, lastName: data.user.lastName, phone: data.user.phone ?? "", gender: data.patient.gender ?? "", dateOfBirth: data.patient.dateOfBirth ?? "", supportPreferences: data.patient.supportPreferences, shareDataWithTherapist: data.patient.shareDataWithTherapist });
  }, [data]);
  const set = (patch: Partial<typeof form>) => { setForm({ ...form, ...patch }); setMessage(null); };
  async function submit(event: FormEvent) {
    event.preventDefault(); setBusy(true); setMessage(null);
    try {
      await api("/profile", { method: "PATCH", body: { firstName: form.firstName.trim(), lastName: form.lastName.trim(), phone: form.phone.trim() || null, gender: form.gender || null, dateOfBirth: form.dateOfBirth || null, supportPreferences: form.supportPreferences, shareDataWithTherapist: form.shareDataWithTherapist } });
      await refresh(); await reload(); setMessage({ kind: "success", text: "Your profile was saved." });
    } catch (err) { setMessage({ kind: "error", text: errorMessage(err) }); } finally { setBusy(false); }
  }
  return (
    <Shell user={user} tab="settings" back="/patient/settings">
      {loading && <Loading />}
      {error && <ErrorState error={error} onRetry={reload} />}
      {data && (
        <form className="th-form th-form--wide" onSubmit={submit} noValidate>
          <Heading kicker="PERSONAL INFORMATION" title="Your profile" />
          <div className="th-form-grid">
            <label className="th-field"><span>First name</span><input value={form.firstName} autoComplete="given-name" onChange={(e) => set({ firstName: e.target.value })} /></label>
            <label className="th-field"><span>Last name</span><input value={form.lastName} autoComplete="family-name" onChange={(e) => set({ lastName: e.target.value })} /></label>
          </div>
          <label className="th-field"><span>Email</span><input value={data.user.email} readOnly /></label>
          <label className="th-field"><span>Phone</span><input type="tel" value={form.phone} autoComplete="tel" placeholder="+20 100 000 0000" onChange={(e) => set({ phone: e.target.value })} /></label>
          <div className="th-form-grid">
            <label className="th-field"><span>Gender</span><select className="th-select" value={form.gender} onChange={(e) => set({ gender: e.target.value })}><option value="">Not specified</option><option>Male</option><option>Female</option></select></label>
            <label className="th-field"><span>Date of birth</span><input type="date" value={form.dateOfBirth} max={new Date().toISOString().slice(0, 10)} onChange={(e) => set({ dateOfBirth: e.target.value })} /></label>
          </div>
          <fieldset className="th-fieldset"><legend>What brings you to MindWell?</legend>
            {["Phobias", "Anxiety", "Other"].map((v) => (
              <label key={v} className="th-check-row th-check-row--compact"><input type="checkbox" checked={form.supportPreferences.includes(v)} onChange={(e) => set({ supportPreferences: e.target.checked ? [...form.supportPreferences, v] : form.supportPreferences.filter((x) => x !== v) })} /><span><strong>{v}</strong></span></label>
            ))}
          </fieldset>
          <h2 className="th-section-label">PRIVACY</h2>
          <label className="th-check-row"><input type="checkbox" checked={form.shareDataWithTherapist} onChange={(e) => set({ shareDataWithTherapist: e.target.checked })} />
            <span><strong>Share my profile details with my therapists</strong><small>Gender, date of birth and what brings you here. Therapists always see your name once you accept their request.</small></span></label>
          {message && <Notice kind={message.kind}>{message.text}</Notice>}
          <button className="th-button th-button--light" disabled={busy}>{busy ? "Saving…" : "Save changes"}</button>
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
        <Heading kicker="YOUR MINDWELL" title="Settings">Manage your account and app preferences.</Heading>
        <div className="th-settings-grid">
          <div>
            <section><h2 className="th-section-label">ACCOUNT</h2><ul className="th-settings-list">
              <SettingsRow icon={<PersonIcon />} label="Personal information" href="/patient/profile" />
              <SettingsRow icon={<PatientsIcon />} label="Privacy and data" href="/patient/therapists" />
            </ul></section>
            <section><h2 className="th-section-label">PREFERENCES</h2><ul className="th-settings-list">
              <SettingsRow icon={<BellIcon />} label="Notifications" href="/patient/notifications" />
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
        if (route === "/patient/settings") return <Settings user={user} />;
        if (route === "/patient/notifications") return <NotificationsPage user={user} />;
        const m = route.match(/^\/patient\/sessions\/([\w-]{36})$/);
        if (m) return <SessionDetail key={m[1]} user={user} sessionId={m[1]!} />;
        return <Shell user={user}><div className="th-result"><h1>Page not found</h1><p>This page doesn't exist.</p><Link className="th-button th-button--light" href="/patient">Back to dashboard</Link></div></Shell>;
      }}
    </RequireRole>
  );
}
