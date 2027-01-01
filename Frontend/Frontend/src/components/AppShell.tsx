import { Component, useEffect, useId, useRef, useState } from "react";
import type { ButtonHTMLAttributes, FormEvent, ReactNode } from "react";
import { Link, navigate } from "../lib/router";
import { api, errorMessage, timeAgo, useApi } from "../lib/api";
import type { NotificationItem, Role, SessionStatus, SessionUser, VrStatus } from "../lib/api";
import { homeFor, useAuth } from "../lib/auth";
import LanguageToggle from "./LanguageToggle";
import { AuthStars } from "./Atmosphere";
import ThemeToggle from "./ThemeToggle";
import { BackIcon, BellIcon, CalendarIcon, CheckCircleIcon, HomeIcon, PatientsIcon, SettingsIcon, ShieldIcon, VrIcon } from "./TherapistIcons";
import "../styles/auth.css";
import "../styles/therapist.css";
import { tr } from "../lib/i18n";
import { notificationText } from "../lib/notifications";
import { ConsentGate } from "./Consent";
import { TwoStepForm } from "./Safety";
import { DevConfirmLink } from "../pages/Auth";

/* ------------------------------------------------------------------ navigation */

export type Tab = "settings" | "home" | "patients" | "sessions" | "vr" | "therapists" | "review" | "messages" | "approvals" | "practice" | "audit" | "live" | "features" | "requests" | "none";
type NavItem = { id: Tab; label: string; href: string; icon: ReactNode };
const NAV: Record<Role, NavItem[]> = {
  THERAPIST: [
    { id: "settings", label: "Settings", href: "/therapist/settings", icon: <SettingsIcon /> },
    { id: "home", label: "Home", href: "/therapist", icon: <HomeIcon /> },
    { id: "patients", label: "Patients", href: "/therapist/patients", icon: <PatientsIcon /> },
    { id: "sessions", label: "Sessions", href: "/therapist/schedule", icon: <CalendarIcon /> },
    { id: "approvals", label: "Approvals", href: "/therapist/approvals", icon: <CheckCircleIcon /> },
    { id: "vr", label: "VR Scenes", href: "/therapist/scenes", icon: <VrIcon /> },
  ],
  PATIENT: [
    { id: "settings", label: "Settings", href: "/patient/settings", icon: <SettingsIcon /> },
    { id: "home", label: "Dashboard", href: "/patient", icon: <HomeIcon /> },
    { id: "sessions", label: "Sessions", href: "/patient/sessions", icon: <CalendarIcon /> },
    { id: "practice", label: "Practice", href: "/patient/homework", icon: <CheckCircleIcon /> },
    { id: "therapists", label: "Therapists", href: "/patient/therapists", icon: <PatientsIcon /> },
  ],
  ADMIN: [
    { id: "review", label: "Verification", href: "/admin", icon: <ShieldIcon /> },
    { id: "live", label: "Live", href: "/admin/live", icon: <VrIcon /> },
    { id: "features", label: "Features", href: "/admin/features", icon: <CheckCircleIcon /> },
    { id: "requests", label: "Data requests", href: "/admin/requests", icon: <PatientsIcon /> },
    { id: "messages", label: "Messages", href: "/admin/messages", icon: <BellIcon /> },
    { id: "audit", label: "Audit", href: "/admin/audit", icon: <CheckCircleIcon /> },
    { id: "settings", label: "Settings", href: "/admin/settings", icon: <SettingsIcon /> },
  ],
};
const ROLE_LABEL: Record<Role, string> = { THERAPIST: "Therapist", PATIENT: "Patient", ADMIN: "Administrator" };

function useUnreadCount() {
  const [unread, setUnread] = useState(0);
  useEffect(() => {
    let active = true;
    const load = () => api<{ unread: number }>("/notifications").then((r) => active && setUnread(r.unread)).catch(() => {});
    load();
    const timer = window.setInterval(load, 60_000);
    window.addEventListener("mw:notifications", load);
    return () => { active = false; window.clearInterval(timer); window.removeEventListener("mw:notifications", load); };
  }, []);
  return unread;
}
export const refreshUnread = () => window.dispatchEvent(new Event("mw:notifications"));

export function Avatar({ user, size = 44 }: { user: Pick<SessionUser, "firstName" | "lastName">; size?: number }) {
  const initials = `${user.firstName[0] ?? ""}${user.lastName[0] ?? ""}`.toUpperCase();
  return <span className="th-avatar th-avatar--initials" style={{ width: size, height: size, fontSize: size * 0.36 }} aria-hidden="true">{initials || "?"}</span>;
}

export function Shell({ user, tab = "none", children, back, hideNav }: { user: SessionUser; tab?: Tab; children: ReactNode; back?: string; hideNav?: boolean }) {
  const unread = useUnreadCount();
  const base = homeFor(user.role);
  const profileHref = user.role === "ADMIN" ? "/admin/settings" : `${base}/profile`;
  return (
    <div className={`th-page${hideNav ? " th-page--no-nav" : ""}`}>
      <AuthStars />
      <header className="th-topbar">
        {back ? (
          <button type="button" className="th-icon-button th-back" aria-label={tr("Go back")} onClick={() => navigate(back)}><BackIcon /></button>
        ) : (
          <Link className="th-avatar-link" href={profileHref} aria-label={tr("Your profile")}><Avatar user={user} /></Link>
        )}
        <Link className="th-brand" href={base}>{tr("MindScene")}</Link>
        <div className="th-topbar-right">
          <LanguageToggle /><ThemeToggle compact />
          {user.role === "PATIENT" && user.patientCode && <span className="th-role"><span className="th-role-label">{tr("Your code")}{" "}</span><strong>{user.patientCode}</strong></span>}
          {user.role === "ADMIN" && <span className="th-role">{tr(ROLE_LABEL[user.role])}</span>}
          <Link className="th-icon-button th-bell" href={`${base === "/" ? "" : base}/notifications`} aria-label={unread ? tr("Notifications, {0} unread", [unread]) : tr("Notifications")}>
            <BellIcon />{unread > 0 && <span className="th-badge" aria-hidden="true">{unread > 99 ? "99+" : unread}</span>}
          </Link>
        </div>
      </header>
      <div className="th-main">{children}</div>
      {!hideNav && (
        <nav className="th-bottom-nav" aria-label={user.role !== "ADMIN" ? tr("Main navigation") : tr("{0} navigation", [tr(ROLE_LABEL[user.role])])}>
          {NAV[user.role].map((item) => (
            <Link key={item.id} href={item.href} className={item.id === tab ? "is-active" : ""} aria-current={item.id === tab ? "page" : undefined}>
              {item.icon}<span>{tr(item.label)}</span>
            </Link>
          ))}
        </nav>
      )}
    </div>
  );
}

/** Keeps one broken screen from blanking the whole app; offers a reload instead. */
export class ScreenErrorBoundary extends Component<{ children: ReactNode }, { error: Error | null }> {
  state = { error: null as Error | null };
  static getDerivedStateFromError(error: Error) { return { error }; }
  componentDidCatch(error: Error) { console.error("Screen error:", error.message, error.stack); }
  render() {
    if (!this.state.error) return this.props.children;
    return (
      <div className="th-page th-page--no-nav"><div className="th-main"><div className="th-result" role="alert">
        <span className="th-kicker">{tr("MINDSCENE")}</span><h1>{tr("Something went wrong")}</h1><p>{tr("This screen ran into a problem. Reloading usually fixes it.")}</p>
        <button type="button" className="th-button th-button--primary" onClick={() => window.location.reload()}>{tr("Reload this page")}</button>
      </div></div></div>
    );
  }
}

/** Renders children only for a signed-in user with the given role. */
export function RequireRole({ role, children }: { role: Role; children: (user: SessionUser) => ReactNode }) {
  const { user, loading } = useAuth();
  if (loading) return <FullPageMessage title={tr("Loading…")} />;
  if (!user) return <FullPageMessage title={tr("Sign in to continue")} cta={{ href: "/sign-in", label: tr("Sign in") }}>{tr("Sign in with your MindScene account to open this page.")}</FullPageMessage>;
  if (user.role !== role) {
    return <FullPageMessage title={tr("This area isn't available for your account")} cta={{ href: homeFor(user.role), label: tr("Go to your dashboard") }}>{tr("You're signed in with this account type: {0}. This page is for: {1}.", [tr(ROLE_LABEL[user.role]), tr(ROLE_LABEL[role])])}</FullPageMessage>;
  }
  // Signed in, but the email isn't confirmed yet: the server refuses everything else, so ask for that first.
  if (user.accountStatus === "PENDING_EMAIL_VERIFICATION") return <ConfirmEmailGate user={user} />;
  // The server refuses everything else until the second step is set up, so the page asks for it first.
  if (user.twoFactor?.required && !user.twoFactor.enabled) {
    return (
      <div className="th-page th-page--no-nav"><AuthStars /><div className="th-floating-toggle"><LanguageToggle /><ThemeToggle compact /></div>
        <div className="th-main"><div className="th-narrow th-narrow--wide">
          <Heading kicker={tr("ONE MORE STEP")} title={tr("Protect your account")}>{tr("Set up two-step sign-in to continue.")}</Heading>
          <TwoStepForm user={user} /><SignOutLink />
        </div></div>
      </div>
    );
  }
  if (user.consentNeeded) return <ConsentGate user={user} foot={<SignOutLink />} />;
  return <ScreenErrorBoundary>{children(user)}</ScreenErrorBoundary>;
}

/** Shown to a signed-in account whose email is still waiting for confirmation. */
function ConfirmEmailGate({ user }: { user: SessionUser }) {
  const { refresh } = useAuth();
  // The link is usually opened in another tab. Check again when the person comes back to this one, and every few
  // seconds while it is open, so the dashboard opens by itself once the email is confirmed.
  useEffect(() => {
    const again = () => { if (document.visibilityState === "visible") void refresh(); };
    const timer = window.setInterval(again, 5000);
    window.addEventListener("focus", again); document.addEventListener("visibilitychange", again);
    return () => { window.clearInterval(timer); window.removeEventListener("focus", again); document.removeEventListener("visibilitychange", again); };
  }, [refresh]);
  const [devLink, setDevLink] = useState("");
  const [note, setNote] = useState(""); const [error, setError] = useState(""); const [busy, setBusy] = useState(false);
  const resend = async () => {
    setBusy(true); setError(""); setNote("");
    try {
      const answer = await api<{ devVerificationUrl?: string }>("/auth/resend-verification", { method: "POST", body: { email: user.email } });
      setDevLink(answer.devVerificationUrl ?? "");
      if (!answer.devVerificationUrl) setNote(tr("A new link is on its way. Look in your spam folder too."));
    }
    catch (err) { setError(errorMessage(err)); } finally { setBusy(false); }
  };
  const check = async () => {
    setBusy(true); setError(""); setNote("");
    const me = await refresh();
    setBusy(false);
    if (me?.accountStatus === "PENDING_EMAIL_VERIFICATION") setError(tr("Your email isn't confirmed yet. Open the link in the email we sent, then try again."));
  };
  return (
    <div className="th-page th-page--no-nav"><AuthStars /><div className="th-floating-toggle"><LanguageToggle /><ThemeToggle compact /></div>
      <div className="th-main th-main--centered"><div className="th-narrow">
        <Heading kicker={tr("ONE MORE STEP")} title={tr("Confirm your email")}>{tr("We sent a confirmation link to {0}. Open it to unlock your account, then come back here.", [user.email])}</Heading>
        <DevConfirmLink url={devLink} />
        {note && <p className="mw-message is-success" role="status">{note}</p>}
        {error && <p className="mw-message is-error" role="alert">{error}</p>}
        <div className="th-actions">
          <button type="button" className="th-button th-button--primary" onClick={check} disabled={busy}>{tr("I've confirmed it")}</button>
          <button type="button" className="th-button th-button--light" onClick={resend} disabled={busy}>{busy ? tr("Sending…") : tr("Send the link again")}</button>
        </div>
        <SignOutLink />
      </div></div>
    </div>
  );
}

export function FullPageMessage({ title, children, cta }: { title: string; children?: ReactNode; cta?: { href: string; label: string } }) {
  return (
    <div className="th-page th-page--no-nav">
      <AuthStars />
      <div className="th-floating-toggle"><LanguageToggle /><ThemeToggle compact /></div>
      <div className="th-main"><div className="th-result" role={cta ? undefined : "status"}>
        <span className="th-kicker">{tr("MINDSCENE")}</span><h1>{title}</h1>{children && <p>{children}</p>}
        {cta && <Link className="th-button th-button--primary" href={cta.href}>{cta.label}</Link>}
      </div></div>
    </div>
  );
}

/* ------------------------------------------------------------------ building blocks */

export function Heading({ kicker, title, children, actions }: { kicker: string; title: string; children?: ReactNode; actions?: ReactNode }) {
  return (
    <div className="th-heading-row">
      <div className="th-heading">
        <span className="th-kicker">{kicker}</span>
        <h1>{title}</h1>
        {children && <p>{children}</p>}
      </div>
      {actions && <div className="th-heading-actions">{actions}</div>}
    </div>
  );
}

export const Chip = ({ children, active, ...props }: { children: ReactNode; active?: boolean } & ButtonHTMLAttributes<HTMLButtonElement>) => (
  <button type="button" className={`th-chip${active ? " is-active" : ""}`} aria-pressed={active} {...props}>{children}</button>
);

export const Loading = ({ label = tr("Loading…") }: { label?: string }) => <p className="th-loading" role="status"><span className="th-spinner" aria-hidden="true" />{label}</p>;

export function ErrorState({ error, onRetry }: { error: unknown; onRetry?: () => void }) {
  return (
    <div className="mw-message is-error th-error-state" role="alert">
      <span>{errorMessage(error)}</span>
      {onRetry && <button type="button" className="th-text-button" onClick={onRetry}>{tr("Try again")}</button>}
    </div>
  );
}

export const Empty = ({ children }: { children: ReactNode }) => <p className="th-empty th-card">{children}</p>;

export function Notice({ kind, children }: { kind: "error" | "success" | "info"; children: ReactNode }) {
  if (!children) return null;
  return <div className={`mw-message ${kind === "error" ? "is-error" : kind === "success" ? "is-success" : "th-info"}`} role={kind === "error" ? "alert" : "status"}>{children}</div>;
}

const STATUS_LABEL: Record<SessionStatus, string> = { SCHEDULED: "Scheduled", IN_PROGRESS: "In progress", COMPLETED: "Completed", CANCELLED: "Cancelled" };
export const SessionStatusBadge = ({ status }: { status: SessionStatus }) => <span className={`th-status th-status--${status.toLowerCase()}`}>{tr(STATUS_LABEL[status])}</span>;

const VR_LABEL: Record<VrStatus, string> = { NOT_CONNECTED: "Not connected", WAITING: "Waiting for VR application", CONNECTED: "Connected", DISCONNECTED: "Disconnected" };
export const VrBadge = ({ status }: { status: VrStatus }) => <span className={`th-vr th-vr--${status.toLowerCase()}`}><i aria-hidden="true" />{tr(VR_LABEL[status])}</span>;

export function ConfirmDialog({ title, children, confirmLabel, cancelLabel = tr("Keep it"), onConfirm, onCancel, danger = true, busy }: { title: string; children: ReactNode; confirmLabel: string; cancelLabel?: string; onConfirm: () => void; onCancel: () => void; danger?: boolean; busy?: boolean }) {
  const titleId = useId();
  const firstButton = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    firstButton.current?.focus();
    const onKey = (event: KeyboardEvent) => { if (event.key === "Escape") onCancel(); };
    document.addEventListener("keydown", onKey);
    return () => { document.removeEventListener("keydown", onKey); previous?.focus(); };
  }, [onCancel]);
  return (
    <div className="th-dialog-backdrop" onClick={(e) => { if (e.target === e.currentTarget) onCancel(); }}>
      <div className="th-dialog" role="alertdialog" aria-modal="true" aria-labelledby={titleId}>
        <h2 id={titleId}>{title}</h2>
        <div className="th-dialog-body">{children}</div>
        <button ref={firstButton} type="button" className="th-button th-button--light" onClick={onCancel}>{cancelLabel}</button>
        <button type="button" className={`th-button ${danger ? "th-button--danger" : "th-button--primary"}`} onClick={onConfirm} disabled={busy}>{busy ? tr("Working…") : confirmLabel}</button>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ shared pages */

export function NotificationsPage({ user }: { user: SessionUser }) {
  const { data, error, loading, reload } = useApi<{ unread: number; notifications: NotificationItem[] }>("/notifications");
  const [filter, setFilter] = useState<"all" | "unread">("all");
  const items = (data?.notifications ?? []).filter((n) => filter === "all" || !n.readAt);
  const open = async (n: NotificationItem) => {
    if (!n.readAt) { await api(`/notifications/${n.id}/read`, { method: "POST" }).catch(() => {}); refreshUnread(); void reload(); }
    if (n.link) navigate(n.link);
  };
  const readAll = async () => { await api("/notifications/read-all", { method: "POST" }).catch(() => {}); refreshUnread(); void reload(); };
  const today = new Date().toDateString();
  return (
    <Shell user={user} tab="none">
      <div className="th-narrow">
        <Heading kicker={tr("NOTIFICATIONS")} title={tr("Notifications")} />
        <div className="th-toolbar">
          <div className="th-chip-row" role="group" aria-label={tr("Filter notifications")}>
            <Chip active={filter === "all"} onClick={() => setFilter("all")}>{tr("All")}</Chip>
            <Chip active={filter === "unread"} onClick={() => setFilter("unread")}>{tr("Unread{0}", [data?.unread ? ` · ${data.unread}` : ""])}</Chip>
          </div>
          {data?.unread ? <button type="button" className="th-text-button" onClick={readAll}>{tr("Mark all as read")}</button> : null}
        </div>
        {loading && <Loading />}
        {error && <ErrorState error={error} onRetry={reload} />}
        {data && items.length === 0 && <Empty>{filter === "unread" ? tr("You're all caught up.") : tr("No notifications yet.")}</Empty>}
        {(["today", "earlier"] as const).map((group) => {
          const groupItems = items.filter((n) => (new Date(n.createdAt).toDateString() === today) === (group === "today"));
          if (!groupItems.length) return null;
          return (
            <section key={group} aria-label={group === "today" ? tr("Today") : tr("Earlier")}>
              <h2 className="th-section-label">{group === "today" ? tr("TODAY") : tr("EARLIER")}</h2>
              <ul className="th-stack th-stack--tight">
                {groupItems.map((n) => (
                  <li key={n.id}>
                    <button type="button" className={`th-card th-notification${n.readAt ? "" : " is-unread"}`} onClick={() => open(n)}>
                      {!n.readAt && <span className="th-dot"><span className="th-sr">{tr("Unread:")}{" "}</span></span>}
                      <span className="th-notification-title">{notificationText(n).title}</span>
                      <span className="th-notification-time">{timeAgo(n.createdAt)}</span>
                      <span className="th-notification-body">{notificationText(n).body}</span>
                    </button>
                  </li>
                ))}
              </ul>
            </section>
          );
        })}
      </div>
    </Shell>
  );
}

export function ChangePasswordForm() {
  const [current, setCurrent] = useState(""); const [next, setNext] = useState(""); const [confirm, setConfirm] = useState("");
  const [busy, setBusy] = useState(false); const [error, setError] = useState(""); const [done, setDone] = useState(false);
  async function submit(event: FormEvent) {
    event.preventDefault(); setError(""); setDone(false);
    if (next !== confirm) { setError(tr("The new passwords don't match.")); return; }
    if (!/(?=.*\d)(?=.*[^A-Za-z0-9]).{8,}/.test(next)) { setError(tr("Use 8+ characters, 1 number and 1 symbol.")); return; }
    setBusy(true);
    try { await api("/auth/change-password", { body: { currentPassword: current, newPassword: next } }); setDone(true); setCurrent(""); setNext(""); setConfirm(""); }
    catch (err) { setError(errorMessage(err)); } finally { setBusy(false); }
  }
  return (
    <form className="th-panel th-panel--auto th-form-panel" onSubmit={submit} noValidate>
      <h2>{tr("Change password")}</h2>
      <label className="th-field"><span>{tr("Current password")}</span><input type="password" autoComplete="current-password" value={current} onChange={(e) => setCurrent(e.target.value)} required /></label>
      <label className="th-field"><span>{tr("New password")}</span><input type="password" autoComplete="new-password" value={next} onChange={(e) => setNext(e.target.value)} required /></label>
      <label className="th-field"><span>{tr("Confirm new password")}</span><input type="password" autoComplete="new-password" value={confirm} onChange={(e) => setConfirm(e.target.value)} required /></label>
      <p className="th-fineprint">{tr("Changing your password signs you out on your other devices.")}</p>
      <Notice kind="error">{error}</Notice>
      <Notice kind="success">{done ? tr("Your password was changed.") : ""}</Notice>
      <button className="th-button th-button--primary" disabled={busy || !current || !next}>{busy ? tr("Saving…") : tr("Change password")}</button>
    </form>
  );
}

function SignOutLink() {
  const { busy, run } = useSignOut();
  return <button type="button" className="th-text-button" disabled={busy} onClick={run}>{busy ? tr("Signing out…") : tr("Sign out")}</button>;
}

export function useSignOut() {
  const { signOut } = useAuth();
  const [busy, setBusy] = useState(false);
  return { busy, run: async () => { setBusy(true); await signOut(); navigate("/sign-in"); } };
}
