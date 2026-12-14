import { useEffect, useState } from "react";
import { Link, navigate, usePath } from "../lib/router";
import { API_BASE, api, errorMessage, formatDate, formatDateTime, useApi } from "../lib/api";
import type { SessionUser } from "../lib/api";
import { ChangePasswordForm, Chip, Empty, ErrorState, Heading, Loading, Notice, NotificationsPage, RequireRole, Shell, useSignOut } from "../components/AppShell";

type Status = "PENDING_REVIEW" | "APPROVED" | "REJECTED" | "INCOMPLETE";
const STATUS_LABEL: Record<Status, string> = { PENDING_REVIEW: "Waiting for review", APPROVED: "Approved", REJECTED: "Needs changes", INCOMPLETE: "Not submitted" };
type Row = { userId: string; name: string; email: string; professionalTitle: string | null; specialization: string | null; verificationStatus: Status; submittedAt: string | null };
type Detail = {
  therapist: {
    professionalTitle: string | null; specialization: string | null; licenseNumber: string | null; bio: string | null; clinicAddress: string | null; gender: string | null;
    dateOfBirth: string | null; hasVrHeadset: boolean | null; verificationStatus: Status; submittedAt: string | null;
    user: { firstName: string; lastName: string; email: string; phone: string | null; createdAt: string };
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
        <Heading kicker="ADMINISTRATION" title="Therapist verification">Check each therapist's license and documents before they can work with patients.</Heading>
        <div className="th-chip-row" role="group" aria-label="Filter by status">
          {(Object.keys(STATUS_LABEL) as Status[]).map((s) => <Chip key={s} active={s === status} onClick={() => navigate(`/admin?status=${s}`)}>{STATUS_LABEL[s]}</Chip>)}
        </div>
        {loading && <Loading />}
        {error && <ErrorState error={error} onRetry={reload} />}
        {data && data.therapists.length === 0 && <Empty>No therapists in this list.</Empty>}
        {data && data.therapists.length > 0 && (
          <section className="th-panel th-panel--auto"><ul className="th-rows">
            {data.therapists.map((t) => (
              <li key={t.userId}><Link className="th-row th-row--link" href={`/admin/therapists/${t.userId}`}>
                <div><strong>{t.name}</strong><span>{[t.professionalTitle, t.specialization].filter(Boolean).join(" · ") || t.email}{t.submittedAt ? ` · submitted ${formatDate(t.submittedAt)}` : ""}</span></div>
                <span className="th-chip">Open</span>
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
  const t = data?.therapist;
  async function decide(decision: "APPROVED" | "REJECTED") {
    setBusy(decision); setMessage(null);
    try { await api(`/admin/therapists/${userId}/review`, { body: { decision, ...(reason.trim() ? { reason: reason.trim() } : {}) } }); setMessage({ kind: "success", text: decision === "APPROVED" ? "Therapist approved. They were notified." : "Changes requested. The therapist was notified." }); setReason(""); await reload(); }
    catch (err) { setMessage({ kind: "error", text: errorMessage(err) }); } finally { setBusy(""); }
  }
  return (
    <Shell user={user} tab="review" back="/admin">
      <div className="th-narrow th-narrow--wide">
        {loading && <Loading />}
        {error && <ErrorState error={error} onRetry={reload} />}
        {t && (
          <>
            <Heading kicker="VERIFICATION REVIEW" title={`${t.user.firstName} ${t.user.lastName}`} actions={<span className="th-tag">{STATUS_LABEL[t.verificationStatus]}</span>} />
            <dl className="th-card th-details">
              <div><dt>EMAIL</dt><dd className="th-break">{t.user.email}</dd></div>
              <div><dt>PROFESSIONAL TITLE</dt><dd>{t.professionalTitle ?? "—"}</dd></div>
              <div><dt>SPECIALIZATION</dt><dd>{t.specialization ?? "—"}</dd></div>
              <div><dt>LICENSE NUMBER</dt><dd>{t.licenseNumber ?? "—"}</dd></div>
              <div><dt>CLINIC</dt><dd>{t.clinicAddress ?? "—"}</dd></div>
              <div><dt>REGISTERED</dt><dd>{formatDate(t.user.createdAt)}{t.submittedAt ? ` · submitted ${formatDateTime(t.submittedAt)}` : ""}</dd></div>
            </dl>
            <section className="th-card">
              <h2 className="th-section-label">DOCUMENTS</h2>
              {t.documents.length === 0 && <p className="th-muted">No documents uploaded.</p>}
              <ul className="th-doc-list">{t.documents.map((d) => (
                <li key={d.id}><div><strong>{d.documentType.replace(/_/g, " ").toLowerCase().replace(/^\w/, (c) => c.toUpperCase())}</strong><span>{d.fileName} · {formatDate(d.uploadedAt)}</span></div>
                  <a className="th-chip" href={`${API_BASE}/api/therapist/documents/${d.id}/file`} target="_blank" rel="noreferrer">View</a></li>
              ))}</ul>
            </section>
            {t.reviews.length > 0 && (
              <section className="th-card"><h2 className="th-section-label">PREVIOUS REVIEWS</h2>
                <ul className="th-doc-list">{t.reviews.map((r) => <li key={r.submissionNumber}><div><strong>{r.decision === "APPROVED" ? "Approved" : "Changes requested"}</strong><span>{formatDateTime(r.reviewedAt)}{r.rejectionReason ? ` · ${r.rejectionReason}` : ""}</span></div></li>)}</ul>
              </section>
            )}
            {message && <Notice kind={message.kind}>{message.text}</Notice>}
            {t.verificationStatus === "PENDING_REVIEW" && (
              <section className="th-panel th-panel--auto">
                <h2>Decision</h2>
                <label className="th-field"><span>Note for the therapist (required when requesting changes)</span><textarea className="th-textarea" rows={3} maxLength={1000} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. The license document is unreadable. Please upload a clearer scan." /></label>
                <div className="th-actions">
                  <button type="button" className="th-button th-button--primary th-button--small" disabled={Boolean(busy)} onClick={() => decide("APPROVED")}>{busy === "APPROVED" ? "Approving…" : "Approve"}</button>
                  <button type="button" className="th-button th-button--outline th-button--small" disabled={Boolean(busy) || reason.trim().length < 5} onClick={() => decide("REJECTED")}>{busy === "REJECTED" ? "Sending…" : "Request changes"}</button>
                </div>
              </section>
            )}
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
        <Heading kicker="ADMINISTRATION" title="Contact messages">Messages sent from the Support page.</Heading>
        {loading && <Loading />}
        {error && <ErrorState error={error} onRetry={reload} />}
        {data && data.messages.length === 0 && <Empty>No messages yet.</Empty>}
        <ul className="th-stack">{data?.messages.map((m) => (
          <li key={m.id} className="th-card"><div className="th-appointment-head"><h2>{m.name}</h2><span className="th-notification-time">{formatDateTime(m.createdAt)}</span></div>
            <p className="th-muted"><a href={`mailto:${m.email}`}>{m.email}</a>{m.topic ? ` · ${m.topic}` : ""}</p><p className="th-message-text">{m.message}</p></li>
        ))}</ul>
      </div>
    </Shell>
  );
}

function AdminSettings({ user }: { user: SessionUser }) {
  const signOut = useSignOut();
  return (
    <Shell user={user} tab="settings">
      <div className="th-narrow th-narrow--wide">
        <Heading kicker="ADMINISTRATION" title="Settings" />
        <ChangePasswordForm />
        <button type="button" className="th-button th-button--outline" onClick={signOut.run} disabled={signOut.busy}>{signOut.busy ? "Signing out…" : "Sign out"}</button>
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
        if (route === "/admin/messages") return <Messages user={user} />;
        if (route === "/admin/settings") return <AdminSettings user={user} />;
        if (route === "/admin/notifications") return <NotificationsPage user={user} />;
        const m = route.match(/^\/admin\/therapists\/([\w-]{36})$/);
        if (m) return <Review key={m[1]} user={user} userId={m[1]!} />;
        return <Shell user={user}><div className="th-result"><h1>Page not found</h1><Link className="th-button th-button--light" href="/admin">Back</Link></div></Shell>;
      }}
    </RequireRole>
  );
}
