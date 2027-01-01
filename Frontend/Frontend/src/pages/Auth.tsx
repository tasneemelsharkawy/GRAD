import { useEffect, useId, useRef, useState } from "react";
import { ConsentBoxes, MISSING_CONSENT, agreedToAll, consentBody } from "../components/Consent";
import type { FormEvent, KeyboardEvent, ReactNode } from "react";
import { Link, navigate, usePath } from "../lib/router";
import logo from "../assets/icons/logo.svg";
import maleAvatar from "../assets/avatars/male-avatar.webp";
import femaleAvatar from "../assets/avatars/female-avatar.webp";
import vrHeadset from "../assets/illustrations/vr-headset.webp";
import { AuthStars, FlowerPetals } from "../components/Atmosphere";
import "../styles/auth.css";
import { ApiError, api } from "../lib/api";
import { homeFor, useAuth } from "../lib/auth";
import LanguageToggle from "../components/LanguageToggle";
import ThemeToggle from "../components/ThemeToggle";
import ClinicLocationPicker from "../components/ClinicLocationPicker";
import { locale, tr } from "../lib/i18n";

type ApiResult = { message?: string; user?: { id: string; firstName: string; lastName: string; email: string; role: string; accountStatus: string; therapistVerificationStatus?: string | null } };

// All auth calls go to the real backend; the session is an httpOnly cookie set by the server.
const request = (path: string, body?: unknown, method = "POST") =>
  api<ApiResult>(`/auth${path}`, { method, ...(body !== undefined ? { body } : {}) });

// Email and password from the first sign-up screen. Kept in memory only (never in storage) until
// the profile steps are finished and the account is created with name and role in one request.
let pendingCredentials: { email: string; password: string } | null = null;

// The certificate and national ID chosen on the credentials step. Files can't go into sessionStorage, so they are
// kept in memory (like the password) until the account exists, then sent with the pass from the register answer.
type SignupFiles = { certificate?: File; nationalId?: File };
let pendingFiles: SignupFiles = {};
const DOCUMENT_TYPES = ["application/pdf", "image/png", "image/jpeg"];
const readBase64 = (file: File) => new Promise<string>((resolve, reject) => { const r = new FileReader(); r.onload = () => resolve(String(r.result).split(",")[1] ?? ""); r.onerror = () => reject(r.error); r.readAsDataURL(file); });

function FilePick({ label, hint, file, onPick, onError }: { label: string; hint: string; file?: File; onPick: (file: File) => void; onError: (message: string) => void }) {
  const id = useId();
  return <div className="mw-field"><span id={`${id}-label`}>{label}</span>
    <label className={`mw-upload mw-upload-card ${file ? "has-file" : ""}`} htmlFor={id}>
      <input id={id} type="file" accept="image/png,image/jpeg,application/pdf" aria-labelledby={`${id}-label`} aria-describedby={`${id}-hint`} onChange={e => {
        const picked = e.target.files?.[0]; e.target.value = "";
        if (!picked) return;
        if (!DOCUMENT_TYPES.includes(picked.type)) { onError(tr("Upload a PDF, PNG or JPG file.")); return; }
        if (picked.size > 5 * 1024 * 1024) { onError(tr("Files must be 5 MB or smaller.")); return; }
        onPick(picked);
      }} />
      <svg viewBox="0 0 24 24" aria-hidden="true">{file ? <path d="m5 12.5 4.2 4.2L19 7"/> : <path d="M12 16V4m0 0-4.5 4.5M12 4l4.5 4.5M4.5 15.5v3a1.5 1.5 0 0 0 1.5 1.5h12a1.5 1.5 0 0 0 1.5-1.5v-3"/>}</svg>
      <span><strong>{file ? file.name : tr("Choose a photo or PDF")}</strong><small id={`${id}-hint`}>{file ? tr("Tap to choose another file") : hint}</small></span>
    </label>
  </div>;
}

// Development without a mail server: the backend hands back the confirmation link, shown on the page to click.
let devLinkFromSignUp = "";
export function DevConfirmLink({ url }: { url?: string }) {
  if (!url) return null;
  return <div className="mw-message is-success" role="status">{tr("No mail server is set up, so here is your confirmation link:")}{" "}<a href={url}>{tr("Confirm my email")}</a></div>;
}

function Header({ authLinks = true }: { authLinks?: boolean }) {
  return <header className="mw-header">
    <Link className="mw-brand" href="/"><img src={logo} alt="" /><span>{tr("MindScene")}</span></Link>
    <nav className="mw-public-links" aria-label={tr("Main navigation")}><a href="/learn-more#about">{tr("About")}</a><a href="/learn-more#how-it-works">{tr("How it works")}</a><a href="/learn-more#experiences">{tr("Experiences")}</a><a href="/support">{tr("Support")}</a></nav>
    <div className="mw-header-actions"><LanguageToggle /><ThemeToggle />{authLinks && <><Link className="mw-header-cta" href="/sign-in">{tr("Sign In")}</Link><Link className="mw-header-cta mw-header-cta--ghost" href="/sign-up">{tr("Sign Up")}</Link></>}</div>
  </header>;
}

// authLinks=false on the sign-in and sign-up forms: their own tabs already switch between the two.
function AuthShell({ children, variant = "signin", authLinks = true }: { children: ReactNode; variant?: "signin" | "signup" | "recovery"; authLinks?: boolean }) {
  return <section className={`mw-auth-page mw-auth-page--${variant}`}><FlowerPetals /><AuthStars /><Header authLinks={authLinks} />{children}</section>;
}

function Message({ error, success }: { error?: string; success?: string }) {
  if (!error && !success) return null;
  // Errors interrupt the screen reader (alert); success notes are polite (status).
  return <div className={`mw-message ${error ? "is-error" : "is-success"}`} role={error ? "alert" : "status"}>{error || success}</div>;
}

function PasswordInput({ value, onChange, placeholder, autoComplete }: { value: string; onChange: (v: string) => void; placeholder: string; autoComplete: string }) {
  const [visible, setVisible] = useState(false);
  const inputId = useId();
  return <div className="mw-input mw-password-input"><input id={inputId} type={visible ? "text" : "password"} value={value} onChange={e => onChange(e.target.value)} placeholder={placeholder} autoComplete={autoComplete} required /><button type="button" aria-controls={inputId} aria-label={visible ? tr("Hide password") : tr("Show password")} onClick={() => setVisible(v => !v)}>{visible ? tr("Hide") : tr("Show")}</button></div>;
}

function AuthIntro({ signup = false }: { signup?: boolean }) {
  return <div className="mw-auth-intro">
    <span className="mw-auth-kicker">{tr("YOUR ACCOUNT")}</span>
    <h1>{signup ? tr("Create your account") : tr("Welcome back")}</h1>
    <p>{signup ? tr("Sign up to get started with MindScene.") : tr("Sign in to continue your calm practice.")}</p>
    <div className="mw-auth-tabs"><Link className={!signup ? "active" : ""} href="/sign-in">{tr("Sign in")}</Link><Link className={signup ? "active" : ""} href="/sign-up">{tr("Sign up")}</Link></div>
  </div>;
}

function SignIn() {
  const { refresh, user: current } = useAuth();
  const [email, setEmail] = useState(""); const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false); const [error, setError] = useState("");
  const [unverified, setUnverified] = useState(false);
  const [ticket, setTicket] = useState(""); const [code, setCode] = useState(""); // the second step, for accounts that use it
  async function submit(e: FormEvent) {
    e.preventDefault(); setBusy(true); setError(""); setUnverified(false);
    try {
      if (ticket) await request("/2fa/verify", { ticket, code: code.trim() });
      else {
        const answer = await request("/login", { email: email.trim(), password }) as { ticket?: string };
        if (answer.ticket) { setTicket(answer.ticket); setPassword(""); return; }
      }
      const me = await refresh();
      navigate(homeFor(me?.role));
    } catch (err) {
      const message = err instanceof Error ? err.message : tr("Unable to sign in.");
      if (err instanceof ApiError && err.code === "ACCOUNT_SUSPENDED") { navigate("/account-suspended"); return; }
      if (err instanceof ApiError && err.code === "EMAIL_NOT_VERIFIED") setUnverified(true);
      if (err instanceof ApiError && err.code === "TICKET_EXPIRED") { setTicket(""); setCode(""); }
      setError(message);
    } finally { setBusy(false); }
  }
  if (current) return <AuthShell><div className="mw-auth-content"><div className="mw-auth-intro"><span className="mw-auth-kicker">{tr("YOUR ACCOUNT")}</span><h1>{tr("Welcome back")}</h1><p>{tr("You're already signed in as {0}.", [current.firstName])}</p></div><div className="mw-auth-form"><Link className="mw-primary-button" href={homeFor(current.role)}>{tr("Go to your dashboard")}</Link></div></div></AuthShell>;
  if (ticket) return <AuthShell><div className="mw-auth-content"><div className="mw-auth-intro"><span className="mw-auth-kicker">{tr("YOUR ACCOUNT")}</span><h1>{tr("Second step")}</h1><p>{tr("Enter the code from your authenticator app. If you lost it, use one of your recovery codes.")}</p></div><form className="mw-auth-form" onSubmit={submit}>
    <label className="mw-field"><span>{tr("Code")}</span><div className="mw-input"><input name="code" value={code} dir="ltr" maxLength={20} autoComplete="one-time-code" autoFocus onChange={e => setCode(e.target.value)} required /></div></label>
    <Message error={error} /><button className="mw-primary-button" disabled={busy}>{busy ? tr("Checking…") : tr("Sign In")}</button>
    <button type="button" className="mw-secondary-button" onClick={() => { setTicket(""); setCode(""); setError(""); }}>{tr("Go back")}</button>
  </form></div></AuthShell>;
  return <AuthShell authLinks={false}><div className="mw-auth-content"><AuthIntro /><form className="mw-auth-form" onSubmit={submit}>
    <label className="mw-field"><span>{tr("Email")}</span><div className="mw-input"><input type="email" value={email} onChange={e => setEmail(e.target.value)} placeholder={tr("you@example.com")} autoComplete="email" required /></div></label>
    <label className="mw-field"><span>{tr("Password")}</span><PasswordInput value={password} onChange={setPassword} placeholder={tr("Enter your password")} autoComplete="current-password" /></label>
    <div className="mw-forgot-row"><Link href="/forgot-password">{tr("Forgot password?")}</Link></div>
    <Message error={error} />{unverified && <p className="mw-form-foot"><Link href="/email-verification">{tr("Send me the link again")}</Link></p>}<button className="mw-primary-button" disabled={busy}>{busy ? tr("Signing in…") : tr("Sign In")}</button>
  </form></div></AuthShell>;
}

function SignUp() {
  // Coming back from a later step keeps what was typed, so email and password can still be changed.
  const [email, setEmail] = useState(pendingCredentials?.email || ""); const [password, setPassword] = useState(pendingCredentials?.password || ""); const [confirm, setConfirm] = useState(pendingCredentials?.password || "");
  const [error, setError] = useState(""); const [emailTaken, setEmailTaken] = useState(false); const [busy, setBusy] = useState(false);
  async function submit(e: FormEvent) {
    e.preventDefault(); setError(""); setEmailTaken(false);
    if (password !== confirm) { setError(tr("Your passwords do not match.")); return; }
    if (!/(?=.*\d)(?=.*[^A-Za-z0-9]).{8,}/.test(password)) { setError(tr("Use 8+ characters, 1 number and 1 symbol.")); return; }
    if (new TextEncoder().encode(password).length > 72) { setError(tr("Your password is too long. Use 72 characters or fewer.")); return; }
    const normalized = email.trim().toLowerCase();
    // Check the email now, so nobody fills in every step only to find it already has an account.
    setBusy(true);
    try {
      const { available } = await api<{ available: boolean }>("/auth/email-available", { method: "POST", body: { email: normalized } });
      if (!available) { setEmailTaken(true); return; }
    } catch (err) {
      setError(err instanceof Error ? err.message : tr("We couldn't check your email. Please try again."));
      return;
    } finally { setBusy(false); }
    // The account is created at the end of the profile steps, once the name and role are known.
    pendingCredentials = { email: normalized, password };
    navigate("/choose-role");
  }
  return <AuthShell variant="signup" authLinks={false}><div className="mw-auth-content"><AuthIntro signup /><form className="mw-auth-form mw-signup-form" onSubmit={submit}>
    <label className="mw-field"><span>{tr("Email Address")}</span><div className="mw-input"><input type="email" value={email} onChange={e => { setEmail(e.target.value); setEmailTaken(false); }} placeholder={tr("name@example.com")} autoComplete="email" required aria-invalid={emailTaken || undefined} /></div></label>
    <label className="mw-field"><span>{tr("Password")}</span><PasswordInput value={password} onChange={setPassword} placeholder="••••••••" autoComplete="new-password" /><small>{tr("Use 8+ characters, 1 number and 1 symbol")}</small></label>
    <label className="mw-field"><span>{tr("Confirm Password")}</span><PasswordInput value={confirm} onChange={setConfirm} placeholder="••••••••" autoComplete="new-password" /><small>{tr("Re-enter your password to confirm it matches.")}</small></label>
    {emailTaken && <div className="mw-message is-error" role="alert">{tr("An account with this email already exists.")}{" "}<Link href="/sign-in">{tr("Sign in instead")}</Link>{" "}{tr("or use a different email.")}{" "}{tr("Signed up but never confirmed it?")}{" "}<Link href={`/email-verification?email=${encodeURIComponent(email.trim().toLowerCase())}`}>{tr("Send the confirmation link again")}</Link></div>}
    <Message error={error} /><button className="mw-primary-button" disabled={busy}>{busy ? tr("Checking…") : tr("Create Account")}</button>
    <p className="mw-or">{tr("or")}</p><button className="mw-secondary-button" type="button" onClick={() => setError(tr("Additional sign-in options are not connected yet."))}>{tr("Other sign-in options")}</button>
  </form></div></AuthShell>;
}


type SignupDraft = {
  role?: "PATIENT" | "THERAPIST"; gender?: string; firstName?: string; lastName?: string; dob?: string;
  interests?: string[]; hasVr?: string; clinic?: string; licenseNumber?: string; supervisorName?: string; supervisorLicense?: string;
  terms?: boolean; privacy?: boolean; healthData?: boolean; shareData?: boolean;
};
const DRAFT_KEY = "mindscene_signup_draft";
function readDraft(): SignupDraft { try { return JSON.parse(sessionStorage.getItem(DRAFT_KEY) || "{}"); } catch { return {}; } }
// Sign-up answers are kept only for this browser tab (never the password) until the account is created.
function saveDraft(draft: SignupDraft) { try { sessionStorage.setItem(DRAFT_KEY, JSON.stringify(draft)); } catch { /* storage unavailable */ } }

// Date of birth helpers: the field shows DD/MM/YYYY, the draft stores YYYY-MM-DD.
function formatDob(iso?: string) { if (!iso) return ""; const [y, m, d] = iso.split("-"); return `${d}/${m}/${y}`; }
function parseDob(digits: string): string | null {
  const d = Number(digits.slice(0, 2)), m = Number(digits.slice(2, 4)), y = Number(digits.slice(4, 8));
  const date = new Date(y, m - 1, d, 12);
  if (date.getFullYear() !== y || date.getMonth() !== m - 1 || date.getDate() !== d) return null; // e.g. 31/02
  const now = new Date();
  if (date > now || y < now.getFullYear() - 120) return null;
  return `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
}

function ChooseRole() {
  function choose(nextRole: "PATIENT" | "THERAPIST") {
    const draft = { ...readDraft(), role: nextRole };
    saveDraft(draft);
    navigate(nextRole === "PATIENT" ? "/patient-sign-up?step=1" : "/therapist-sign-up?step=1");
  }
  return <AuthShell variant="signup" authLinks={false}><div className="mw-auth-content mw-role-content">
    <div className="mw-auth-intro mw-role-intro"><span className="mw-auth-kicker">{tr("GET STARTED")}</span>
      <div className="mw-role-title-row"><button type="button" className="mw-flow-back" aria-label={tr("Back to email and password")} onClick={() => navigate("/sign-up")}><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M15 18 9 12l6-6M9 12h11"/></svg></button><h1>{tr("Choose Your Role")}</h1><span aria-hidden="true" /></div><p>{tr("Select how you’ll use MindScene.")}</p>{pendingCredentials && <p className="mw-role-account"><span>{tr("Signing up as")}{" "}<strong dir="ltr">{pendingCredentials.email}</strong></span><Link href="/sign-up">{tr("Change email or password")}</Link></p>}</div>
    <div className="mw-role-grid">
      <button type="button" className="mw-role-card" onClick={() => choose("THERAPIST")}><span className="mw-role-icon" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="M8 4.5h8v3H8zM5.5 7.5h13v12h-13z"/><path d="M12 10v7m-3.5-3.5h7"/></svg></span><span><strong>{tr("Therapist")}</strong><small>{tr("Support your patients")}</small></span><i className="mw-role-arrow" aria-hidden="true">›</i></button>
      <button type="button" className="mw-role-card" onClick={() => choose("PATIENT")}><span className="mw-role-icon" aria-hidden="true"><svg viewBox="0 0 24 24"><circle cx="12" cy="7.5" r="3.2"/><path d="M5.5 20v-1.6c0-3 2.6-5.2 6.5-5.2s6.5 2.2 6.5 5.2V20"/></svg></span><span><strong>{tr("Patient")}</strong><small>{tr("Start your sessions")}</small></span><i className="mw-role-arrow" aria-hidden="true">›</i></button>
    </div>
  </div></AuthShell>;
}

function SignupFlow({ role }: { role: "PATIENT" | "THERAPIST" }) {
  const patient = role === "PATIENT";
  const total = patient ? 5 : 7;
  const params = new URLSearchParams(window.location.search);
  const step = Math.min(total, Math.max(1, Number(params.get("step") || 1)));
  const [draft, setDraft] = useState<SignupDraft>(() => ({ ...readDraft(), role }));
  const [error, setError] = useState("");
  const [calendarOpen, setCalendarOpen] = useState(false);
  const dobTriggerRef = useRef<HTMLButtonElement>(null);
  const calendarId = useId();
  const closeCalendar = (restoreFocus = true) => { setCalendarOpen(false); if (restoreFocus) dobTriggerRef.current?.focus(); };
  const onCalendarKey = (e: KeyboardEvent<HTMLDivElement>) => { if (e.key === "Escape") { e.stopPropagation(); closeCalendar(); } };
  const [dobText, setDobText] = useState(() => formatDob(readDraft().dob));
  const dobHintId = useId();
  const [calendarMonth,setCalendarMonth] = useState(() => { const saved = readDraft().dob; const date = saved ? new Date(`${saved}T12:00:00`) : new Date(new Date().getFullYear() - 30, 0, 1); return new Date(date.getFullYear(), date.getMonth(), 1); });
  const update = (patch: Partial<SignupDraft>) => setDraft(old => { const next = { ...old, ...patch }; saveDraft(next); return next; });
  const go = (n: number) => { setError(""); navigate(`/${patient ? "patient" : "therapist"}-sign-up?step=${n}`); };
  const [submitting, setSubmitting] = useState<"" | "account" | "documents">("");
  const [files, setFilesState] = useState<SignupFiles>(pendingFiles);
  const setFiles = (patch: SignupFiles) => setFilesState(old => { const next = { ...old, ...patch }; pendingFiles = next; return next; });
  const finish = async () => {
    if (!agreedToAll(draft, patient)) { setError(tr(MISSING_CONSENT)); return; }
    if (!pendingCredentials) { setError(tr("Your sign-up session has expired. Please enter your email and password again.")); return; }
    setSubmitting("account"); setError("");
    try {
      const profile = {
        ...(draft.gender ? { gender: draft.gender } : {}),
        ...(draft.dob ? { dateOfBirth: draft.dob } : {}),
        ...(patient
          ? { supportPreferences: draft.interests ?? [], shareDataWithTherapist: Boolean(draft.shareData) }
          : { hasVrHeadset: draft.hasVr === "Yes", ...(draft.clinic?.trim() ? { clinicAddress: draft.clinic.trim() } : {}), ...(draft.licenseNumber?.trim() ? { licenseNumber: draft.licenseNumber.trim() } : {}), ...(draft.supervisorName?.trim() ? { supervisorName: draft.supervisorName.trim() } : {}), ...(draft.supervisorLicense?.trim() ? { supervisorLicenseNumber: draft.supervisorLicense.trim() } : {}) }),
      };
      const created = await request("/register", { email: pendingCredentials.email, password: pendingCredentials.password, firstName: (draft.firstName || "").trim(), lastName: (draft.lastName || "").trim(), role, consent: consentBody(patient), profile }) as { devVerificationUrl?: string; documentsTicket?: string };
      devLinkFromSignUp = created.devVerificationUrl ?? "";
      // Therapists: send the license and the national ID now. If that fails, the account still exists and the
      // documents can be uploaded under Verification after signing in.
      let documents = "";
      if (!patient && created.documentsTicket && pendingFiles.certificate && pendingFiles.nationalId) {
        setSubmitting("documents");
        try {
          for (const [documentType, file] of [["LICENSE", pendingFiles.certificate], ["NATIONAL_ID", pendingFiles.nationalId]] as const) {
            await request("/signup-documents", { ticket: created.documentsTicket, documentType, fileName: file.name, mimeType: file.type, data: await readBase64(file) });
          }
          documents = "sent";
        } catch { documents = "failed"; }
      }
      pendingFiles = {};
      sessionStorage.removeItem(DRAFT_KEY);
      const email = pendingCredentials.email;
      pendingCredentials = null;
      navigate(`/email-verification?email=${encodeURIComponent(email)}&role=${role.toLowerCase()}${documents ? `&documents=${documents}` : ""}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : tr("Unable to create your account."));
    } finally { setSubmitting(""); }
  };
  const header = <div className="mw-flow-top"><button type="button" className="mw-flow-back" aria-label={step > 1 ? tr("Go to previous step") : tr("Back to role selection")} onClick={() => step > 1 ? go(step - 1) : navigate("/choose-role")}><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M15 18 9 12l6-6M9 12h11"/></svg></button><div className="mw-flow-progress-label"><span>{tr("SIGN UP")}</span><span>{tr("Step {0} of {1}", [step, total])}</span></div><div className="mw-flow-progress" role="progressbar" aria-label={tr("Sign-up progress")} aria-valuemin={1} aria-valuemax={total} aria-valuenow={step} aria-valuetext={tr("Step {0} of {1}", [step, total])}>{Array.from({ length: total }, (_, i) => <i key={i} className={i < step ? "filled" : ""} />)}</div></div>;
  let title = "", subtitle = "", form: ReactNode = null;
  const genderChoices = <div className="mw-choice-grid">{["Male", "Female"].map(v => <button key={v} type="button" className={`mw-choice-card ${draft.gender === v ? "selected" : ""}`} aria-pressed={draft.gender === v} onClick={() => update({ gender: v })}><span className="mw-choice-avatar" aria-hidden="true"><img src={v === "Male" ? maleAvatar : femaleAvatar} alt="" /></span><strong>{tr(v)}</strong><i className="mw-choice-radio">{draft.gender === v ? "✓" : ""}</i></button>)}</div>;
  const nameFields = <div className="mw-flow-fields"><label className="mw-field"><span>{tr("First name")}</span><div className="mw-input"><input value={draft.firstName || ""} onChange={e => update({ firstName: e.target.value })} placeholder={tr("Enter your first name")} autoComplete="given-name" /></div></label><label className="mw-field"><span>{tr("Last name")}</span><div className="mw-input"><input value={draft.lastName || ""} onChange={e => update({ lastName: e.target.value })} placeholder={tr("Enter your last name")} autoComplete="family-name" /></div></label></div>;
  const pickDob = (iso: string) => { update({ dob: iso }); setDobText(formatDob(iso)); const d = new Date(`${iso}T12:00:00`); setCalendarMonth(new Date(d.getFullYear(), d.getMonth(), 1)); };
  const typeDob = (raw: string) => {
    const digits = raw.replace(/\D/g, "").slice(0, 8);
    const text = [digits.slice(0, 2), digits.slice(2, 4), digits.slice(4)].filter(Boolean).join("/");
    setDobText(text); setError("");
    const iso = digits.length === 8 ? parseDob(digits) : null;
    if (iso) pickDob(iso); else if (draft.dob) update({ dob: undefined });
  };
  const monthStart = new Date(calendarMonth.getFullYear(), calendarMonth.getMonth(), 1);
  const calendarOffset = (monthStart.getDay() + 6) % 7;
  const daysInMonth = new Date(calendarMonth.getFullYear(), calendarMonth.getMonth() + 1, 0).getDate();
  const today = new Date(); today.setHours(23, 59, 59, 999);
  const calendarCells = Array.from({ length: Math.ceil((calendarOffset + daysInMonth) / 7) * 7 }, (_, i) => i - calendarOffset + 1);
  const dobField = <div className="mw-field mw-dob-field"><span>{tr("Date of birth")}</span><div className="mw-dob-picker">
    <div className="mw-input mw-dob-input"><input value={dobText} onChange={e => typeDob(e.target.value)} placeholder={tr("DD/MM/YYYY")} inputMode="numeric" autoComplete="bday" aria-label={tr("Date of birth, day month year")} aria-describedby={dobHintId} maxLength={10} /><button ref={dobTriggerRef} type="button" className="mw-dob-calendar-button" aria-label={tr("Choose from calendar")} aria-haspopup="dialog" aria-expanded={calendarOpen} aria-controls={calendarOpen ? calendarId : undefined} onClick={() => setCalendarOpen(v => !v)}><svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3.5" y="5" width="17" height="15" rx="2"/><path d="M7.5 3v4M16.5 3v4M4 9.5h16"/></svg></button></div>
    <small id={dobHintId}>{draft.dob ? new Date(`${draft.dob}T12:00:00`).toLocaleDateString(locale(), { weekday: "long", month: "long", day: "numeric", year: "numeric" }) : tr("Type it, for example 21/04/1995, or pick it from the calendar.")}</small>
    {calendarOpen && <div id={calendarId} className="mw-calendar" role="dialog" aria-label={tr("Choose date of birth")} onKeyDown={onCalendarKey}><div className="mw-calendar-head"><button type="button" aria-label={tr("Previous month")} onClick={() => setCalendarMonth(m => new Date(m.getFullYear(), m.getMonth() - 1, 1))}>‹</button><div className="mw-calendar-selects"><select aria-label={tr("Month")} value={calendarMonth.getMonth()} onChange={e => setCalendarMonth(m => new Date(m.getFullYear(), Number(e.target.value), 1))}>{Array.from({ length: 12 }, (_, m) => <option key={m} value={m} disabled={calendarMonth.getFullYear() === today.getFullYear() && m > today.getMonth()}>{new Date(2000, m, 1).toLocaleDateString(locale(), { month: "short" })}</option>)}</select><select aria-label={tr("Year")} value={calendarMonth.getFullYear()} onChange={e => setCalendarMonth(m => { const year = Number(e.target.value); const month = year === today.getFullYear() ? Math.min(m.getMonth(), today.getMonth()) : m.getMonth(); return new Date(year, month, 1); })}>{Array.from({ length: 101 }, (_, i) => today.getFullYear() - i).map(year => <option key={year} value={year}>{year}</option>)}</select></div><button type="button" aria-label={tr("Next month")} disabled={calendarMonth.getFullYear() === today.getFullYear() && calendarMonth.getMonth() >= today.getMonth()} onClick={() => setCalendarMonth(m => new Date(m.getFullYear(), m.getMonth() + 1, 1))}>›</button></div><div className="mw-calendar-grid mw-calendar-weekdays">{["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].map(day => <span key={day}>{tr(day)}</span>)}</div><div className="mw-calendar-grid">{calendarCells.map((day, i) => { const valid = day > 0 && day <= daysInMonth; const date = valid ? new Date(calendarMonth.getFullYear(), calendarMonth.getMonth(), day) : null; const value = date ? `${date.getFullYear()}-${String(date.getMonth()+1).padStart(2,"0")}-${String(date.getDate()).padStart(2,"0")}` : ""; const isFuture = !!date && date > today; const isSelected = value === draft.dob; return <button key={i} type="button" className={`${valid ? "" : "is-empty"} ${isSelected ? "is-selected" : ""}`} disabled={!valid || isFuture} aria-pressed={isSelected} aria-label={date ? date.toLocaleDateString(locale(), { weekday: "long", month: "long", day: "numeric", year: "numeric" }) : undefined} onClick={() => { pickDob(value); closeCalendar(); }}>{valid ? day : ""}</button>; })}</div></div>}
  </div></div>;
  const consent = <ConsentBoxes patient={patient} agreed={draft} onChange={patch => { setError(""); update(patch); }}>
    {patient && <label><input type="checkbox" checked={!!draft.shareData} onChange={e => update({ shareData: e.target.checked })}/><span><strong>{tr("Also show my therapist my gender, date of birth and what brings me here")}</strong><small>{tr("Optional")} · {tr("you can change this later in your profile")}</small></span></label>}
  </ConsentBoxes>;
  if (patient) {
    if (step === 1) { title = tr("Choose your gender"); subtitle = tr("Select an option to get started."); form = genderChoices; }
    if (step === 2) { title = tr("What’s your name?"); subtitle = tr("Enter your first and last name."); form = nameFields; }
    if (step === 3) { title = tr("Date of birth?"); subtitle = tr("Enter your date of birth."); form = dobField; }
    if (step === 4) { title = tr("What brings you here?"); subtitle = tr("Choose all that apply. You can change this later."); form = <div className="mw-interest-list">{["Phobias", "Anxiety", "Other"].map(v => <label key={v}><input type="checkbox" checked={(draft.interests || []).includes(v)} onChange={e => update({ interests: e.target.checked ? [...(draft.interests || []), v] : (draft.interests || []).filter(x => x !== v) })}/><span>{tr(v)}</span></label>)}</div>; }
    if (step === 5) { title = tr("Your data, your choice"); subtitle = tr("MindScene stores mental-health information. Please review and agree before you start."); form = consent; }
  } else {
    if (step === 1) { title = tr("What’s your name?"); subtitle = tr("Enter your first and last name."); form = nameFields; }
    if (step === 2) { title = tr("Choose your gender"); subtitle = tr("Select an option to get started."); form = genderChoices; }
    if (step === 3) { title = tr("Date of birth?"); subtitle = tr("Enter your date of birth."); form = dobField; }
    if (step === 4) { title = tr("Do you have VR?"); subtitle = tr("Meta Quest or a similar headset."); form = <><div className="mw-interest-list mw-vr-options">{["Yes", "No"].map(v => <label key={v} className={draft.hasVr === v ? "selected" : ""}><input type="radio" name="vr" checked={draft.hasVr === v} onChange={() => update({ hasVr: v })}/><span>{tr(v)}</span></label>)}</div><div className="mw-vr-illustration"><img src={vrHeadset} alt={tr("Purple virtual reality headset illustration")} /></div></>; }
    if (step === 5) { title = tr("Clinic location?"); subtitle = tr("Find your clinic on the map, or type its address."); form = <div className="mw-clinic-location"><ClinicLocationPicker value={draft.clinic || ""} onChange={clinic => update({ clinic })} /></div>; }
    if (step === 6) { title = tr("Your credentials?"); subtitle = tr("Enter your license number and add a photo of your license and of your national ID."); form = <div className="mw-flow-fields">
      <label className="mw-field"><span>{tr("Professional license number")}</span><div className="mw-input"><input value={draft.licenseNumber || ""} onChange={e => update({ licenseNumber: e.target.value })} placeholder={tr("As shown on your license")} autoComplete="off" /></div></label>
      <FilePick label={tr("Professional license")} hint={tr("Your license to practise, with its last day. A degree is not enough · PDF, PNG or JPG, up to 5 MB")} file={files.certificate} onPick={certificate => { setError(""); setFiles({ certificate }); }} onError={setError} />
      <FilePick label={tr("National ID")} hint={tr("A clear photo of the front of your national ID · PDF, PNG or JPG, up to 5 MB")} file={files.nationalId} onPick={nationalId => { setError(""); setFiles({ nationalId }); }} onError={setError} />
      <label className="mw-field"><span>{tr("Supervisor's name (only if you must work under supervision)")}</span><div className="mw-input"><input value={draft.supervisorName || ""} maxLength={120} onChange={e => update({ supervisorName: e.target.value })} autoComplete="off" /></div></label>
      <label className="mw-field"><span>{tr("Supervisor's license number")}</span><div className="mw-input"><input value={draft.supervisorLicense || ""} maxLength={60} onChange={e => update({ supervisorLicense: e.target.value })} autoComplete="off" /></div></label>
      <p className="mw-form-copy">{tr("Our team reviews your license and ID before you can work with patients. We'll let you know when it's done.")}</p>
    </div>; }
    if (step === 7) { title = tr("Your data, your choice"); subtitle = tr("MindScene stores mental-health information. Please review and agree before you start."); form = consent; }
  }
  function next() {
    if (step === 1 && !patient && (!draft.firstName?.trim() || !draft.lastName?.trim())) { setError(tr("Enter your first and last name to continue.")); return; }
    if ((patient && step === 1 || !patient && step === 2) && !draft.gender) { setError(tr("Please select an option to continue.")); return; }
    if ((patient && step === 2 || !patient && step === 1) && (!draft.firstName?.trim() || !draft.lastName?.trim())) { setError(tr("Enter your first and last name to continue.")); return; }
    if ((patient && step === 2 || !patient && step === 1) && [draft.firstName, draft.lastName].some(n => { const len = (n || "").trim().length; return len < 2 || len > 50; })) { setError(tr("First and last name must each be 2 to 50 characters.")); return; }
    if (step === 3 && !draft.dob) { setError(dobText ? tr("Enter a real date of birth as DD/MM/YYYY (not in the future).") : tr("Please enter your date of birth.")); return; }
    if (step === 3 && draft.dob) { const dob = new Date(`${draft.dob}T12:00:00`); const adult = new Date(dob.getFullYear() + 18, dob.getMonth(), dob.getDate()); if (adult > new Date()) { setError(tr("You must be at least 18 years old to use MindScene.")); return; } }
    if (!patient && step === 4 && !draft.hasVr) { setError(tr("Please select Yes or No.")); return; }
    if (!patient && step === 5 && !draft.clinic?.trim()) { setError(tr("Please enter your clinic address.")); return; }
    if (!patient && step === 6 && (draft.licenseNumber || "").trim().length < 3) { setError(tr("Enter your license number.")); return; }
    if (!patient && step === 6 && !files.certificate) { setError(tr("Add a photo or PDF of your license.")); return; }
    if (!patient && step === 6 && [draft.supervisorName, draft.supervisorLicense].some(v => v?.trim() && v.trim().length < 3)) { setError(tr("The supervisor's name and license number need at least 3 characters.")); return; }
    if (!patient && step === 6 && !files.nationalId) { setError(tr("Add a photo or PDF of your national ID.")); return; }
    if (step === total) { finish(); return; }
    go(step + 1);
  }
  return <AuthShell variant="signup" authLinks={false}><div className="mw-flow-wrap">{header}<div className="mw-flow-card"><span className="mw-auth-kicker">{patient ? tr("PATIENT SIGN UP") : tr("THERAPIST SIGN UP")}</span><h1>{title}</h1><p>{subtitle}</p><div className="mw-flow-form">{form}</div><Message error={error}/><div className="mw-flow-actions"><button type="button" className="mw-primary-button" onClick={next} disabled={Boolean(submitting)}>{step === total ? (submitting === "documents" ? tr("Uploading your documents…") : submitting ? tr("Creating your account…") : tr("Agree and finish sign-up")) : <>{tr("Continue")}{" "}<span className="arrow" aria-hidden="true">→</span></>}</button>{patient && step === 4 && <button className="mw-flow-skip" onClick={() => go(5)}>{tr("Not now")}</button>}</div></div></div></AuthShell>;
}

function ForgotPassword() {
  const [email, setEmail] = useState(""); const [busy, setBusy] = useState(false); const [error, setError] = useState(""); const [sent, setSent] = useState(false);
  async function submit(e: FormEvent) { e.preventDefault(); setBusy(true); setError(""); try { await request("/forgot-password", { email: email.trim() }); setSent(true); } catch (err) { setError(err instanceof Error ? err.message : tr("Unable to process your request.")); } finally { setBusy(false); } }
  return <AuthShell variant="recovery"><div className="mw-recovery-wrap"><span className="mw-auth-kicker">{tr("ACCOUNT RECOVERY")}</span><h1>{sent ? tr("Check your inbox") : tr("Forgot password?")}</h1><p>{sent ? tr("If an active account exists for this email, a reset link has been sent.") : tr("Enter your email and we will send a reset link.")}</p>{!sent && <form className="mw-auth-form" onSubmit={submit}><label className="mw-field"><span>{tr("Email Address")}</span><div className="mw-input"><input type="email" value={email} onChange={e => setEmail(e.target.value)} placeholder={tr("name@example.com")} required /></div></label><Message error={error} /><button className="mw-primary-button" disabled={busy}>{busy ? tr("Sending…") : tr("Send reset link →")}</button></form>}<p className="mw-form-foot"><Link href="/sign-in">{tr("← Back to sign in")}</Link></p></div></AuthShell>;
}

function ResetPassword() {
  const token = new URLSearchParams(window.location.search).get("token") || "";
  const [password, setPassword] = useState(""); const [confirm, setConfirm] = useState(""); const [busy, setBusy] = useState(false); const [error, setError] = useState(""); const [done, setDone] = useState(false);
  async function submit(e: FormEvent) { e.preventDefault(); setError(""); if (!token) { setError(tr("This reset link is missing its token. Please request a new one.")); return; } if (password !== confirm) { setError(tr("Your passwords do not match.")); return; } setBusy(true); try { await request("/reset-password", { token, newPassword: password }); setDone(true); } catch (err) { setError(err instanceof Error ? err.message : tr("Unable to reset your password.")); } finally { setBusy(false); } }
  return <AuthShell variant="recovery"><div className="mw-recovery-wrap"><span className="mw-auth-kicker">{tr("ACCOUNT RECOVERY")}</span><h1>{done ? tr("Password updated") : tr("Create a new password")}</h1><p>{done ? tr("Your password has been changed. You can now sign in.") : tr("Choose a new password for your account.")}</p>{!done && <form className="mw-auth-form" onSubmit={submit}><label className="mw-field"><span>{tr("New Password")}</span><PasswordInput value={password} onChange={setPassword} placeholder={tr("New password")} autoComplete="new-password" /></label><label className="mw-field"><span>{tr("Confirm Password")}</span><PasswordInput value={confirm} onChange={setConfirm} placeholder={tr("Confirm password")} autoComplete="new-password" /></label><Message error={error} /><button className="mw-primary-button" disabled={busy}>{busy ? tr("Updating…") : tr("Update password")}</button></form>}<p className="mw-form-foot"><Link href="/sign-in">{tr("Go to Sign In")}</Link></p></div></AuthShell>;
}


/** The link expires after a day, and an email can get lost. The answer never says whether the address has an account. */
function ResendLink({ known }: { known: string }) {
  const [email, setEmail] = useState(known); const [busy, setBusy] = useState(false); const [error, setError] = useState(""); const [sent, setSent] = useState(false);
  const [devLink, setDevLink] = useState(known ? devLinkFromSignUp : "");
  async function submit(e: FormEvent) {
    e.preventDefault(); setBusy(true); setError(""); setSent(false);
    try { const answer = await request("/resend-verification", { email: email.trim() }) as { devVerificationUrl?: string }; setDevLink(answer.devVerificationUrl ?? ""); setSent(true); }
    catch (err) { setError(err instanceof Error ? err.message : tr("Unable to process your request.")); } finally { setBusy(false); }
  }
  return <form className="mw-auth-form" onSubmit={submit}>
    {!known && <label className="mw-field"><span>{tr("Email Address")}</span><div className="mw-input"><input type="email" value={email} onChange={e => setEmail(e.target.value)} placeholder={tr("name@example.com")} required /></div></label>}
    <DevConfirmLink url={devLink} />
    <Message error={error} success={sent && !devLink ? tr("If this address is waiting for confirmation, a new link has been sent.") : ""} />
    <button className="mw-secondary-button" disabled={busy}>{busy ? tr("Sending…") : tr("Send the link again")}</button>
  </form>;
}

function EmailVerificationScreen() {
  const params = new URLSearchParams(window.location.search);
  const email = params.get("email") ?? "";
  const therapist = params.get("role") === "therapist";
  const documents = params.get("documents");
  return <AuthShell variant="recovery"><div className="mw-recovery-wrap mw-verification-wrap"><span className="mw-auth-kicker">{tr("VERIFY EMAIL")}</span><div className="mw-verify-icon">✉</div>
    <h1>{tr("Check your email")}</h1>
    {!email ? <p>{tr("Enter your email and we will send the verification link again. Look in your spam folder too.")}</p> : <p>{tr("Your account was created. We sent a verification link to")}{" "}<strong>{email}</strong>{tr(". Open it to activate your account, then sign in.{0}", [!therapist ? "" : documents === "sent" ? " " + tr("Your certificate and national ID were sent for review. We'll let you know when it's done.") : " " + tr("After you sign in, upload your certificate and national ID under Verification so our team can review your profile.")])}</p>}
    <ResendLink known={email} />
    <Link className="mw-primary-button" href="/sign-in">{tr("Go to sign in →")}</Link>
  </div></AuthShell>;
}

function VerifyEmail() {
  const { refresh } = useAuth();
  const [message, setMessage] = useState(tr("Verifying your email address…")); const [ok, setOk] = useState(false); const [failed, setFailed] = useState(false);
  // Tokens are single-use; React StrictMode runs effects twice in development, so only send the request once.
  const started = useRef(false);
  useEffect(() => {
    if (started.current) return; started.current = true;
    const token = new URLSearchParams(window.location.search).get("token");
    if (!token) { setFailed(true); setMessage(tr("This verification link is missing its token.")); return; }
    request(`/verify-email?token=${encodeURIComponent(token)}`, undefined, "GET")
      .then(async () => {
        setOk(true); setMessage(tr("Your email is verified. Your account is now active, so you can sign in."));
        // Signed in already in this browser (sign-in is allowed before confirming): open the dashboard straight away.
        const me = await refresh();
        if (me) navigate(homeFor(me.role));
      })
      .catch(err => { setFailed(true); setMessage(err instanceof Error ? err.message : tr("This link may have expired.")); });
  }, []);
  return <AuthShell variant="recovery"><div className="mw-recovery-wrap"><span className="mw-auth-kicker">{tr("EMAIL VERIFICATION")}</span><h1>{ok ? tr("You're all set") : failed ? tr("We couldn't verify your email") : tr("Confirming your email")}</h1><p>{message}</p>{ok && <Link className="mw-primary-button" href="/sign-in">{tr("Sign in →")}</Link>}{failed && <ResendLink known="" />}</div></AuthShell>;
}

function AccountSuspended() {
  return <AuthShell variant="signup"><div className="mw-complete-wrap">
    <div className="mw-complete-mark" aria-hidden="true"><svg viewBox="0 0 24 24" width="30" height="30" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round"><circle cx="12" cy="12" r="8.5" /><path d="M12 7.5V12l3 2" /></svg></div>
    <span className="mw-auth-kicker">{tr("ACCOUNT STATUS")}</span>
    <h1>{tr("Account temporarily suspended")}</h1>
    <div className="mw-review-steps">
      <strong>{tr("WHAT HAPPENS NEXT")}</strong>
      <p className="mw-suspended-copy">{tr("Your account access is temporarily paused. Contact support for information about the review and the next steps.")}</p>
      <div><p>{tr("Account access")}<small>{tr("Paused")}</small></p></div>
      <div><p>{tr("Support review")}<small>{tr("Contact us")}</small></p></div>
      <div><p>{tr("Next update")}<small>{tr("Pending")}</small></p></div>
    </div>
    <Link className="mw-primary-button" href="/support">{tr("Contact support →")}</Link>
    <p className="mw-form-foot mw-suspended-foot"><Link href="/sign-in">{tr("Back to sign in")}</Link></p>
  </div></AuthShell>;
}

function StartSignUp() {
  return <AuthShell variant="signup"><div className="mw-recovery-wrap"><span className="mw-auth-kicker">{tr("GET STARTED")}</span><h1>{tr("Start with your email")}</h1><p>{tr("Enter your email and a password first, then choose your role and complete your profile.")}</p><Link className="mw-primary-button" href="/sign-up">{tr("Create account →")}</Link></div></AuthShell>;
}

export default function Auth() {
  // Includes the query so that moving between sign-up steps (?step=n) also counts as navigation.
  const location = usePath();
  const path = location.split("?")[0];
  const lastLocation = useRef(location);
  useEffect(() => {
    if (lastLocation.current === location) return;
    lastLocation.current = location;
    // After an in-app navigation, move focus to the new page heading so keyboard and screen-reader users are not left at the top of the document.
    const heading = document.querySelector<HTMLElement>("main h1");
    if (!heading) return;
    heading.setAttribute("tabindex", "-1");
    heading.focus({ preventScroll: true });
  }, [location]);
  if (path === "/sign-up") return <SignUp />;
  // The role and profile steps need the email and password from /sign-up (held in memory, so a page refresh clears them).
  if (["/choose-role", "/patient-sign-up", "/therapist-sign-up"].includes(path) && !pendingCredentials) return <StartSignUp />;
  if (path === "/choose-role") return <ChooseRole />;
  if (path === "/patient-sign-up") return <SignupFlow role="PATIENT" />;
  if (path === "/therapist-sign-up") return <SignupFlow role="THERAPIST" />;
  if (path === "/sign-in") return <SignIn />;
  if (path === "/account-suspended") return <AccountSuspended />;
  if (path === "/forgot-password") return <ForgotPassword />;
  if (path === "/reset-password") return <ResetPassword />;
  if (path === "/verify-email") return <VerifyEmail />;
  if (path === "/email-verification") return <EmailVerificationScreen />;
  return null;
}
