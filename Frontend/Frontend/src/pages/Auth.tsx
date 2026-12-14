import { useEffect, useId, useRef, useState } from "react";
import type { FormEvent, KeyboardEvent, ReactNode } from "react";
import { Link, navigate, usePath } from "../lib/router";
import logo from "../assets/icons/logo.svg";
import maleAvatar from "../assets/avatars/male-avatar.webp";
import femaleAvatar from "../assets/avatars/female-avatar.webp";
import vrHeadset from "../assets/illustrations/vr-headset.webp";
import { AuthStars, FlowerPetals } from "../components/Atmosphere";
import "../styles/auth.css";

// In development the Vite dev server proxies /api to the backend (see vite.config.ts), so the
// base URL can stay empty. Set VITE_API_BASE_URL only when the API is on another origin.
const API_BASE = (import.meta.env.VITE_API_BASE_URL || "").replace(/\/$/, "");
// Browser-only preview mode (no backend). Turn on with VITE_AUTH_PREVIEW=true.
const PREVIEW = import.meta.env.VITE_AUTH_PREVIEW === "true";
type ApiResult = { message?: string; accessToken?: string; user?: { id: string; firstName: string; lastName: string; email: string; role: string; accountStatus: string; therapistVerificationStatus?: string | null } };
type ApiError = { message?: string; errors?: { message?: string }[] };

type MockAccount = { id: string; email: string; password: string; firstName: string; lastName: string; role: string; accountStatus: string; therapistVerificationStatus: string | null; verified: boolean; resetToken?: string };
const MOCK_ACCOUNTS_KEY = "mindwell_mock_accounts";
function readMockAccounts(): MockAccount[] { try { return JSON.parse(localStorage.getItem(MOCK_ACCOUNTS_KEY) || "[]"); } catch { return []; } }
function writeMockAccounts(accounts: MockAccount[]) { localStorage.setItem(MOCK_ACCOUNTS_KEY, JSON.stringify(accounts)); }

async function request(path: string, body?: unknown, method = "POST"): Promise<ApiResult> {
  if (PREVIEW) {
    const payload = (body || {}) as Record<string, string>;
    const accounts = readMockAccounts();
    if (path === "/register") {
      const email = (payload.email || "").trim().toLowerCase();
      if (accounts.some(account => account.email === email)) throw new Error("An account with this email already exists.");
      const role = payload.role || "PATIENT";
      const account: MockAccount = { id: `preview-${Date.now()}`, email, password: payload.password || "", firstName: payload.firstName || "", lastName: payload.lastName || "", role, accountStatus: "PENDING_EMAIL_VERIFICATION", therapistVerificationStatus: role === "THERAPIST" ? "INCOMPLETE" : null, verified: false };
      writeMockAccounts([...accounts, account]);
      localStorage.setItem("mindwell_pending_email", email);
      return { message: "Preview account created. Email verification is simulated in this frontend preview." };
    }
    if (path === "/login") {
      const account = accounts.find(item => item.email === (payload.email || "").trim().toLowerCase() && item.password === payload.password);
      if (!account) throw new Error("Email or password is incorrect. Create a preview account first if you haven't signed up.");
      if (!account.verified) throw new Error("Please complete the email verification step before signing in.");
      return { accessToken: `preview-token-${account.id}`, user: { id: account.id, firstName: account.firstName, lastName: account.lastName, email: account.email, role: account.role, accountStatus: account.accountStatus, therapistVerificationStatus: account.therapistVerificationStatus } };
    }
    if (path === "/forgot-password") return { message: "If the account exists, the preview reset flow is ready." };
    if (path === "/reset-password") {
      const email = localStorage.getItem("mindwell_pending_email") || "";
      const account = accounts.find(item => item.email === email);
      if (account) { account.password = payload.newPassword || account.password; writeMockAccounts(accounts); }
      return { message: "Preview password updated." };
    }
    if (path.startsWith("/verify-email")) {
      const email = localStorage.getItem("mindwell_pending_email") || "";
      const account = accounts.find(item => item.email === email);
      if (account) { account.verified = true; account.accountStatus = "ACTIVE"; writeMockAccounts(accounts); }
      return { message: "Preview email verified." };
    }
    return { message: "This action is not available in preview mode." };
  }
  let response: Response;
  try {
    response = await fetch(`${API_BASE}/api/auth${path}`, { method, headers: body ? { "Content-Type": "application/json" } : undefined, body: body ? JSON.stringify(body) : undefined });
  } catch {
    throw new Error("Can't reach the server. Check that the backend is running and try again.");
  }
  const data = await response.json().catch(() => ({})) as ApiResult & ApiError;
  if (!response.ok) {
    // Validation errors come back as { message: "Validation failed", errors: [{ message }] }; show the first specific one.
    const detail = data.errors?.find(issue => issue.message)?.message;
    throw new Error(detail || data.message || "Something went wrong. Please try again.");
  }
  return data;
}

// Email and password from the first sign-up screen. Kept in memory only (never in storage) until
// the profile steps are finished and the account is created with name and role in one request.
let pendingCredentials: { email: string; password: string } | null = null;

function Header() {
  return <header className="mw-header">
    <Link className="mw-brand" href="/"><img src={logo} alt="" /><span>MindWell</span></Link>
    <nav className="mw-public-links" aria-label="Main navigation"><a href="/#about">About</a><a href="/#features">Features</a><a href="/#resources">Resources</a><a href="/#faq">FAQ</a></nav>
    <Link className="mw-header-cta" href="/sign-in">Sign In</Link>
  </header>;
}

function AuthShell({ children, variant = "signin" }: { children: ReactNode; variant?: "signin" | "signup" | "recovery" }) {
  return <section className={`mw-auth-page mw-auth-page--${variant}`}><FlowerPetals /><AuthStars /><Header />{children}</section>;
}

function Message({ error, success }: { error?: string; success?: string }) {
  if (!error && !success) return null;
  // Errors interrupt the screen reader (alert); success notes are polite (status).
  return <div className={`mw-message ${error ? "is-error" : "is-success"}`} role={error ? "alert" : "status"}>{error || success}</div>;
}

function PasswordInput({ value, onChange, placeholder, autoComplete }: { value: string; onChange: (v: string) => void; placeholder: string; autoComplete: string }) {
  const [visible, setVisible] = useState(false);
  const inputId = useId();
  return <div className="mw-input mw-password-input"><input id={inputId} type={visible ? "text" : "password"} value={value} onChange={e => onChange(e.target.value)} placeholder={placeholder} autoComplete={autoComplete} required /><button type="button" aria-controls={inputId} aria-label={visible ? "Hide password" : "Show password"} onClick={() => setVisible(v => !v)}>{visible ? "Hide" : "Show"}</button></div>;
}

function AuthIntro({ signup = false }: { signup?: boolean }) {
  return <div className="mw-auth-intro">
    <span className="mw-auth-kicker">YOUR ACCOUNT</span>
    <h1>{signup ? "Create your account" : "Welcome back"}</h1>
    <p>{signup ? "Sign up to get started with MindWell." : "Sign in to continue your calm practice."}</p>
    <div className="mw-auth-tabs"><Link className={!signup ? "active" : ""} href="/sign-in">Log in</Link><Link className={signup ? "active" : ""} href="/sign-up">Sign up</Link></div>
  </div>;
}

function SignIn() {
  const [email, setEmail] = useState(""); const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false); const [error, setError] = useState(""); const [user, setUser] = useState<ApiResult["user"]>();
  async function submit(e: FormEvent) {
    e.preventDefault(); setBusy(true); setError("");
    try { const data = await request("/login", { email: email.trim(), password }); if (data.accessToken) localStorage.setItem("aeria_access_token", data.accessToken); if (data.user) localStorage.setItem("aeria_user", JSON.stringify(data.user)); setUser(data.user); }
    catch (err) { setError(err instanceof Error ? err.message : "Unable to sign in."); } finally { setBusy(false); }
  }
  if (user) return <AuthShell><div className="mw-auth-content"><div className="mw-auth-intro"><span className="mw-auth-kicker">YOUR ACCOUNT</span><h1>Welcome back</h1><p>You are signed in as {user.role.toLowerCase()}.</p></div><div className="mw-auth-form"><h2>Hello, {user.firstName}.</h2>{user.role === "THERAPIST" && user.therapistVerificationStatus !== "APPROVED" && <p className="mw-form-copy">Your therapist verification status is {user.therapistVerificationStatus?.toLowerCase() || "incomplete"}.</p>}<Link className="mw-primary-button" href="/">Continue</Link></div></div></AuthShell>;
  return <AuthShell><div className="mw-auth-content"><AuthIntro /><form className="mw-auth-form" onSubmit={submit}>
    <label className="mw-field"><span>Email</span><div className="mw-input"><input type="email" value={email} onChange={e => setEmail(e.target.value)} placeholder="you@example.com" autoComplete="email" required /></div></label>
    <label className="mw-field"><span>Password</span><PasswordInput value={password} onChange={setPassword} placeholder="Enter your password" autoComplete="current-password" /></label>
    <div className="mw-forgot-row"><Link href="/forgot-password">Forgot password?</Link></div>
    <Message error={error} /><button className="mw-primary-button" disabled={busy}>{busy ? "Signing in…" : "Sign In"}</button>
    <p className="mw-form-foot">Don't have an account? <Link href="/sign-up">Sign up</Link></p>
  </form></div></AuthShell>;
}

function SignUp() {
  const [email, setEmail] = useState(pendingCredentials?.email || ""); const [password, setPassword] = useState(""); const [confirm, setConfirm] = useState("");
  const [error, setError] = useState("");
  function submit(e: FormEvent) {
    e.preventDefault(); setError("");
    if (password !== confirm) { setError("Your passwords do not match."); return; }
    if (!/(?=.*\d)(?=.*[^A-Za-z0-9]).{8,}/.test(password)) { setError("Use 8+ characters, 1 number and 1 symbol."); return; }
    if (new TextEncoder().encode(password).length > 72) { setError("Your password is too long. Use 72 characters or fewer."); return; }
    // The account is created at the end of the profile steps, once the name and role are known.
    pendingCredentials = { email: email.trim().toLowerCase(), password };
    navigate("/choose-role");
  }
  return <AuthShell variant="signup"><div className="mw-auth-content"><AuthIntro signup /><form className="mw-auth-form mw-signup-form" onSubmit={submit}>
    <label className="mw-field"><span>Email Address</span><div className="mw-input"><input type="email" value={email} onChange={e => setEmail(e.target.value)} placeholder="name@example.com" autoComplete="email" required /></div></label>
    <label className="mw-field"><span>Password</span><PasswordInput value={password} onChange={setPassword} placeholder="••••••••" autoComplete="new-password" /><small>Use 8+ characters, 1 number and 1 symbol</small></label>
    <label className="mw-field"><span>Confirm Password</span><PasswordInput value={confirm} onChange={setConfirm} placeholder="••••••••" autoComplete="new-password" /><small>Re-enter your password to confirm it matches.</small></label>
    <Message error={error} /><button className="mw-primary-button">Create Account</button>
    <p className="mw-or">or</p><button className="mw-secondary-button" type="button" onClick={() => setError("Additional sign-in options are not connected yet.")}>Other sign-in options</button>
  </form></div></AuthShell>;
}


type SignupDraft = {
  role?: "PATIENT" | "THERAPIST"; gender?: string; firstName?: string; lastName?: string; dob?: string;
  interests?: string[]; hasVr?: string; clinic?: string; certificateName?: string; idName?: string;
  terms?: boolean; privacy?: boolean; shareData?: boolean;
};
const DRAFT_KEY = "mindwell_signup_draft";
function readDraft(): SignupDraft { try { return JSON.parse(localStorage.getItem(DRAFT_KEY) || "{}"); } catch { return {}; } }
function saveDraft(draft: SignupDraft) { localStorage.setItem(DRAFT_KEY, JSON.stringify(draft)); }

function ChooseRole() {
  function choose(nextRole: "PATIENT" | "THERAPIST") {
    const draft = { ...readDraft(), role: nextRole };
    saveDraft(draft);
    navigate(nextRole === "PATIENT" ? "/patient-sign-up?step=1" : "/therapist-sign-up?step=1");
  }
  return <AuthShell variant="signup"><div className="mw-auth-content mw-role-content">
    <div className="mw-auth-intro mw-role-intro"><span className="mw-auth-kicker">GET STARTED</span><h1>Choose Your Role</h1><p>Select how you’ll use MindWell.</p></div>
    <div className="mw-role-grid">
      <button type="button" className="mw-role-card" onClick={() => choose("THERAPIST")}><span className="mw-role-icon" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="M8 4.5h8v3H8zM5.5 7.5h13v12h-13z"/><path d="M12 10v7m-3.5-3.5h7"/></svg></span><span><strong>Therapist</strong><small>Support your patients</small></span></button>
      <button type="button" className="mw-role-card" onClick={() => choose("PATIENT")}><span className="mw-role-icon" aria-hidden="true"><svg viewBox="0 0 24 24"><circle cx="12" cy="7.5" r="3.2"/><path d="M5.5 20v-1.6c0-3 2.6-5.2 6.5-5.2s6.5 2.2 6.5 5.2V20"/></svg></span><span><strong>Patient</strong><small>start your sessions</small></span></button>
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
  const [calendarMonth,setCalendarMonth] = useState(() => { const saved = readDraft().dob; const date = saved ? new Date(`${saved}T12:00:00`) : new Date(); return new Date(date.getFullYear(), date.getMonth(), 1); });
  const update = (patch: Partial<SignupDraft>) => setDraft(old => { const next = { ...old, ...patch }; saveDraft(next); return next; });
  const go = (n: number) => { setError(""); navigate(`/${patient ? "patient" : "therapist"}-sign-up?step=${n}`); };
  const [submitting, setSubmitting] = useState(false);
  const finish = async () => {
    if (!draft.terms || !draft.privacy) { setError("Please agree to the Terms of Use and Privacy Policy to continue."); return; }
    if (!pendingCredentials) { setError("Your sign-up session has expired. Please enter your email and password again."); return; }
    setSubmitting(true); setError("");
    try {
      // The backend stores the account basics (email, password, name, role). The other profile
      // answers (gender, date of birth, interests, VR, clinic, documents) have no API yet and stay in this browser.
      await request("/register", { email: pendingCredentials.email, password: pendingCredentials.password, firstName: (draft.firstName || "").trim(), lastName: (draft.lastName || "").trim(), role });
      const email = pendingCredentials.email;
      pendingCredentials = null;
      saveDraft({ ...draft, role });
      navigate(`/email-verification?email=${encodeURIComponent(email)}&role=${role.toLowerCase()}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to create your account.");
    } finally { setSubmitting(false); }
  };
  const header = <div className="mw-flow-top"><button type="button" className="mw-flow-back" aria-label={step > 1 ? "Go to previous step" : "Back to role selection"} onClick={() => step > 1 ? go(step - 1) : navigate("/choose-role")}><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M15 18 9 12l6-6M9 12h11"/></svg></button><div className="mw-flow-progress-label"><span>SIGN UP</span><span>Step {step} of {total}</span></div><div className="mw-flow-progress" role="progressbar" aria-label="Sign-up progress" aria-valuemin={1} aria-valuemax={total} aria-valuenow={step} aria-valuetext={`Step ${step} of ${total}`}>{Array.from({ length: total }, (_, i) => <i key={i} className={i < step ? "filled" : ""} />)}</div></div>;
  let title = "", subtitle = "", form: ReactNode = null;
  const genderChoices = <div className="mw-choice-grid">{["Male", "Female"].map(v => <button key={v} type="button" className={`mw-choice-card ${draft.gender === v ? "selected" : ""}`} aria-pressed={draft.gender === v} onClick={() => update({ gender: v })}><span className="mw-choice-avatar" aria-hidden="true"><img src={v === "Male" ? maleAvatar : femaleAvatar} alt="" /></span><strong>{v}</strong><i className="mw-choice-radio">{draft.gender === v ? "✓" : ""}</i></button>)}</div>;
  const nameFields = <div className="mw-flow-fields"><label className="mw-field"><span>First name</span><div className="mw-input"><input value={draft.firstName || ""} onChange={e => update({ firstName: e.target.value })} placeholder="Enter your first name" autoComplete="given-name" /></div></label><label className="mw-field"><span>Last name</span><div className="mw-input"><input value={draft.lastName || ""} onChange={e => update({ lastName: e.target.value })} placeholder="Enter your last name" autoComplete="family-name" /></div></label></div>;
  const selectedDob = draft.dob ? new Date(`${draft.dob}T12:00:00`) : null;
  const monthStart = new Date(calendarMonth.getFullYear(), calendarMonth.getMonth(), 1);
  const calendarOffset = (monthStart.getDay() + 6) % 7;
  const daysInMonth = new Date(calendarMonth.getFullYear(), calendarMonth.getMonth() + 1, 0).getDate();
  const today = new Date(); today.setHours(23, 59, 59, 999);
  const calendarCells = Array.from({ length: Math.ceil((calendarOffset + daysInMonth) / 7) * 7 }, (_, i) => i - calendarOffset + 1);
  const dobField = <div className="mw-field mw-dob-field"><span>Date of birth</span><div className="mw-dob-picker">
    <button ref={dobTriggerRef} type="button" className="mw-input mw-dob-trigger" aria-haspopup="dialog" aria-expanded={calendarOpen} aria-controls={calendarOpen ? calendarId : undefined} onClick={() => setCalendarOpen(v => !v)}><span>{selectedDob ? selectedDob.toLocaleDateString(undefined, { month: "long", day: "numeric", year: "numeric" }) : "Choose your date of birth"}</span><svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3.5" y="5" width="17" height="15" rx="2"/><path d="M7.5 3v4M16.5 3v4M4 9.5h16"/></svg></button>
    {calendarOpen && <div id={calendarId} className="mw-calendar" role="dialog" aria-label="Choose date of birth" onKeyDown={onCalendarKey}><div className="mw-calendar-head"><button type="button" aria-label="Previous month" onClick={() => setCalendarMonth(m => new Date(m.getFullYear(), m.getMonth() - 1, 1))}>‹</button><strong>{calendarMonth.toLocaleDateString(undefined, { month: "long", year: "numeric" })}</strong><button type="button" aria-label="Next month" disabled={calendarMonth.getFullYear() === today.getFullYear() && calendarMonth.getMonth() >= today.getMonth()} onClick={() => setCalendarMonth(m => new Date(m.getFullYear(), m.getMonth() + 1, 1))}>›</button></div><div className="mw-calendar-grid mw-calendar-weekdays">{["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].map(day => <span key={day}>{day}</span>)}</div><div className="mw-calendar-grid">{calendarCells.map((day, i) => { const valid = day > 0 && day <= daysInMonth; const date = valid ? new Date(calendarMonth.getFullYear(), calendarMonth.getMonth(), day) : null; const value = date ? `${date.getFullYear()}-${String(date.getMonth()+1).padStart(2,"0")}-${String(date.getDate()).padStart(2,"0")}` : ""; const isFuture = !!date && date > today; const isSelected = value === draft.dob; return <button key={i} type="button" className={`${valid ? "" : "is-empty"} ${isSelected ? "is-selected" : ""}`} disabled={!valid || isFuture} aria-pressed={isSelected} aria-label={date ? date.toLocaleDateString(undefined, { weekday: "long", month: "long", day: "numeric", year: "numeric" }) : undefined} onClick={() => { update({ dob: value }); closeCalendar(); }}>{valid ? day : ""}</button>; })}</div><button type="button" className="mw-calendar-today" onClick={() => { const d = new Date(); update({ dob: `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,"0")}-${String(d.getDate()).padStart(2,"0")}` }); setCalendarMonth(new Date(d.getFullYear(), d.getMonth(), 1)); closeCalendar(); }}>Use today</button></div>}
  </div></div>;
  const consent = <div className="mw-consent-list"><label><input type="checkbox" checked={!!draft.terms} onChange={e => update({ terms: e.target.checked })}/><span><strong>I agree to the Terms of Use</strong><small>Required</small></span></label><label><input type="checkbox" checked={!!draft.privacy} onChange={e => update({ privacy: e.target.checked })}/><span><strong>I agree to the Privacy Policy</strong><small>Required</small></span></label><label><input type="checkbox" checked={!!draft.shareData} onChange={e => update({ shareData: e.target.checked })}/><span><strong>Share my data with my therapist</strong><small>Optional · change later in Privacy and data</small></span></label><p>Read the Terms of Use · Privacy Policy</p></div>;
  if (patient) {
    if (step === 1) { title = "Choose your gender"; subtitle = "Select an option to get started."; form = genderChoices; }
    if (step === 2) { title = "What’s your name?"; subtitle = "Enter your first and last name."; form = nameFields; }
    if (step === 3) { title = "Date of birth?"; subtitle = "Enter your date of birth."; form = dobField; }
    if (step === 4) { title = "What brings you here?"; subtitle = "Choose all that apply. You can change this later."; form = <div className="mw-interest-list">{["Phobias", "Anxiety", "Other"].map(v => <label key={v}><input type="checkbox" checked={(draft.interests || []).includes(v)} onChange={e => update({ interests: e.target.checked ? [...(draft.interests || []), v] : (draft.interests || []).filter(x => x !== v) })}/><span>{v}</span></label>)}</div>; }
    if (step === 5) { title = "Your data, your choice"; subtitle = "MindWell stores mental-health information. Please review and agree before you start."; form = consent; }
  } else {
    if (step === 1) { title = "What’s your name?"; subtitle = "Enter your first and last name."; form = nameFields; }
    if (step === 2) { title = "Choose your gender"; subtitle = "Select an option to get started."; form = genderChoices; }
    if (step === 3) { title = "Date of birth?"; subtitle = "Enter your date of birth."; form = dobField; }
    if (step === 4) { title = "Do you have VR?"; subtitle = "Meta Quest or a similar headset."; form = <><div className="mw-interest-list mw-vr-options">{["Yes", "No"].map(v => <label key={v} className={draft.hasVr === v ? "selected" : ""}><input type="radio" name="vr" checked={draft.hasVr === v} onChange={() => update({ hasVr: v })}/><span>{v}</span></label>)}</div><div className="mw-vr-illustration"><img src={vrHeadset} alt="Purple virtual reality headset illustration" /></div></>; }
    if (step === 5) { title = "Clinic location?"; subtitle = "Find your clinic on Google Maps, then add its address."; form = <div className="mw-clinic-location"><label className="mw-field"><span>Clinic address</span><div className="mw-input"><input value={draft.clinic || ""} onChange={e => update({ clinic: e.target.value })} placeholder="Paste or enter your clinic address" autoComplete="street-address" /></div></label><a className="mw-maps-link" href={`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(draft.clinic?.trim() || "")}`} target="_blank" rel="noopener noreferrer"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20 10c0 5-8 12-8 12S4 15 4 10a8 8 0 1 1 16 0Z"/><circle cx="12" cy="10" r="2.5"/></svg><span>Search with Google Maps</span><span aria-hidden="true">↗</span></a><p className="mw-maps-hint">Choose the clinic in Google Maps, copy its address, and paste it above.</p></div>; }
    if (step === 6) { title = "Your credentials?"; subtitle = "Upload your certificate, enter your ID."; form = <div className="mw-flow-fields"><label className="mw-field"><span>Certificate</span><div className="mw-upload"><input type="file" accept=".pdf,.png,.jpg,.jpeg" onChange={e => update({ certificateName: e.target.files?.[0]?.name || "" })}/><small>{draft.certificateName || "Upload PDF or PNG"}</small></div></label><label className="mw-field"><span>National ID</span><div className="mw-upload"><input type="file" accept=".pdf,.png,.jpg,.jpeg" onChange={e => update({ idName: e.target.files?.[0]?.name || "" })}/><small>{draft.idName || "Upload PDF or PNG"}</small></div></label></div>; }
    if (step === 7) { title = "Your data, your choice"; subtitle = "MindWell stores mental-health information. Please review and agree before you start."; form = consent; }
  }
  function next() {
    if (step === 1 && !patient && (!draft.firstName?.trim() || !draft.lastName?.trim())) { setError("Enter your first and last name to continue."); return; }
    if ((patient && step === 1 || !patient && step === 2) && !draft.gender) { setError("Please select an option to continue."); return; }
    if ((patient && step === 2 || !patient && step === 1) && (!draft.firstName?.trim() || !draft.lastName?.trim())) { setError("Enter your first and last name to continue."); return; }
    if ((patient && step === 2 || !patient && step === 1) && [draft.firstName, draft.lastName].some(n => { const len = (n || "").trim().length; return len < 2 || len > 50; })) { setError("First and last name must each be 2 to 50 characters."); return; }
    if ((patient && step === 3 || !patient && step === 3) && !draft.dob) { setError("Please enter your date of birth."); return; }
    if (!patient && step === 4 && !draft.hasVr) { setError("Please select Yes or No."); return; }
    if (!patient && step === 5 && !draft.clinic?.trim()) { setError("Please enter your clinic address."); return; }
    if (!patient && step === 6 && (!draft.certificateName || !draft.idName)) { setError("Please upload both required documents."); return; }
    if (step === total) { finish(); return; }
    go(step + 1);
  }
  return <AuthShell variant="signup"><div className="mw-flow-wrap">{header}<div className="mw-flow-card"><span className="mw-auth-kicker">{patient ? "PATIENT SIGN UP" : "THERAPIST SIGN UP"}</span><h1>{title}</h1><p>{subtitle}</p><div className="mw-flow-form">{form}</div><Message error={error}/><div className="mw-flow-actions"><button type="button" className="mw-primary-button" onClick={next} disabled={submitting}>{step === total ? (submitting ? "Creating your account…" : "Agree and finish sign-up") : <>Continue <span aria-hidden="true">→</span></>}</button>{patient && step === 4 && <button className="mw-flow-skip" onClick={() => go(5)}>Not now</button>}</div></div></div></AuthShell>;
}

function SignupComplete({ therapist = false, approved = false, attention = false }: { therapist?: boolean; approved?: boolean; attention?: boolean }) {
  const title = approved ? "You're verified" : attention ? "Verification needs attention" : therapist ? "Waiting for verification" : "You're all set";
  const subtitle = approved ? "Your profile is approved and visible to patients. They can now find you and book sessions." : attention ? "Our review team could not approve your profile yet. Check the feedback below and update the requested documents." : therapist ? "We’ll email you once your account is approved. You can close the app in the meantime." : "Your patient profile has been saved. You can now continue to MindWell.";
  return <AuthShell variant="signup"><div className="mw-complete-wrap"><span className="mw-auth-kicker">{therapist ? "ACCOUNT REVIEW" : "YOUR ACCOUNT"}</span><div className="mw-complete-mark">{approved ? "✓" : therapist ? "◷" : "✦"}</div><h1>{title}</h1><p>{subtitle}</p>{therapist && <div className="mw-review-steps"><strong>WHAT HAPPENS NEXT</strong><div><span>✓</span><p>Documents received<small>Done</small></p></div><div><span>◷</span><p>{attention ? "Review feedback" : "Certificate and ID check"}<small>{attention ? "Action needed" : "In progress"}</small></p></div><div><span>○</span><p>{attention ? "Resubmit documents" : "Approval email"}<small>Next</small></p></div></div>}<Link className="mw-primary-button" href={approved || !therapist ? "/sign-in" : attention ? "/therapist-sign-up?step=6" : "/sign-in"}>{approved ? "Go to dashboard" : attention ? "Review feedback →" : therapist ? "Continue →" : "Go to Sign In"}</Link></div></AuthShell>;
}

function ForgotPassword() {
  const [email, setEmail] = useState(""); const [busy, setBusy] = useState(false); const [error, setError] = useState(""); const [sent, setSent] = useState(false);
  async function submit(e: FormEvent) { e.preventDefault(); setBusy(true); setError(""); try { await request("/forgot-password", { email: email.trim() }); setSent(true); } catch (err) { setError(err instanceof Error ? err.message : "Unable to process your request."); } finally { setBusy(false); } }
  return <AuthShell variant="recovery"><div className="mw-recovery-wrap"><span className="mw-auth-kicker">ACCOUNT RECOVERY</span><h1>{sent ? "Check your inbox" : "Forgot password?"}</h1><p>{sent ? "If an active account exists for this email, a reset link has been sent." : "Enter your email and we will send a reset link."}</p>{!sent && <form className="mw-auth-form" onSubmit={submit}><label className="mw-field"><span>Email Address</span><div className="mw-input"><input type="email" value={email} onChange={e => setEmail(e.target.value)} placeholder="name@example.com" required /></div></label><Message error={error} /><button className="mw-primary-button" disabled={busy}>{busy ? "Sending…" : "Send reset link →"}</button></form>}<p className="mw-form-foot"><Link href="/sign-in">← Back to sign in</Link></p></div></AuthShell>;
}

function ResetPassword() {
  const token = new URLSearchParams(window.location.search).get("token") || "";
  const [password, setPassword] = useState(""); const [confirm, setConfirm] = useState(""); const [busy, setBusy] = useState(false); const [error, setError] = useState(""); const [done, setDone] = useState(false);
  async function submit(e: FormEvent) { e.preventDefault(); setError(""); if (!token) { setError("This reset link is missing its token. Please request a new one."); return; } if (password !== confirm) { setError("Your passwords do not match."); return; } setBusy(true); try { await request("/reset-password", { token, newPassword: password }); setDone(true); } catch (err) { setError(err instanceof Error ? err.message : "Unable to reset your password."); } finally { setBusy(false); } }
  return <AuthShell variant="recovery"><div className="mw-recovery-wrap"><span className="mw-auth-kicker">ACCOUNT RECOVERY</span><h1>{done ? "Password updated" : "Create a new password"}</h1><p>{done ? "Your password has been changed. You can now sign in." : "Choose a new password for your account."}</p>{!done && <form className="mw-auth-form" onSubmit={submit}><label className="mw-field"><span>New Password</span><PasswordInput value={password} onChange={setPassword} placeholder="New password" autoComplete="new-password" /></label><label className="mw-field"><span>Confirm Password</span><PasswordInput value={confirm} onChange={setConfirm} placeholder="Confirm password" autoComplete="new-password" /></label><Message error={error} /><button className="mw-primary-button" disabled={busy}>{busy ? "Updating…" : "Update password"}</button></form>}<p className="mw-form-foot"><Link href="/sign-in">Go to Sign In</Link></p></div></AuthShell>;
}


function EmailVerificationScreen() {
  const params = new URLSearchParams(window.location.search);
  const email = params.get("email") || "your email address";
  const therapist = params.get("role") === "therapist";
  const [verified, setVerified] = useState(false);
  async function simulateVerification() { await request("/verify-email?preview=1", undefined, "GET"); setVerified(true); }
  const nextStep = therapist ? " After you sign in, your therapist profile will be reviewed by our team." : "";
  return <AuthShell variant="recovery"><div className="mw-recovery-wrap mw-verification-wrap"><span className="mw-auth-kicker">VERIFY EMAIL</span><div className="mw-verify-icon">✉</div>
    <h1>{verified ? "Email verified" : "Check your email"}</h1>
    <p>{verified ? `Your preview account is verified. You can now sign in.${nextStep}` : <>Your account was created. We sent a verification link to <strong>{email}</strong>. Open it to activate your account, then sign in.{nextStep}</>}</p>
    {!verified && !PREVIEW && import.meta.env.DEV && <p className="mw-verify-resend">Email sending isn't set up yet: in development, the link is printed in the backend terminal.</p>}
    {PREVIEW && !verified ? <button className="mw-primary-button" type="button" onClick={simulateVerification}>Simulate email verification</button> : <Link className="mw-primary-button" href="/sign-in">Go to sign in →</Link>}
  </div></AuthShell>;
}
function VerifyCodeScreen() {
  const email = new URLSearchParams(window.location.search).get("email") || "name@example.com";
  const [code, setCode] = useState("");
  const [notice, setNotice] = useState("");
  return <AuthShell variant="recovery"><div className="mw-recovery-wrap mw-verification-wrap"><span className="mw-auth-kicker">VERIFY EMAIL</span><div className="mw-verify-icon">✧</div><h1>Enter your code</h1><p>Enter the 6-digit code we sent to <strong>{email}</strong>.</p><label className="mw-field"><span>Verification code</span><div className="mw-input mw-code-input"><input inputMode="numeric" autoComplete="one-time-code" maxLength={6} value={code} onChange={e => setCode(e.target.value.replace(/\D/g, "").slice(0,6))} placeholder="· · · · · ·" /></div></label><Message error={notice}/><button className="mw-primary-button" onClick={() => setNotice("The connected backend verifies email through a secure email link, not a six-digit OTP. Open the verification link sent to your inbox instead.")}>Verify email</button><p className="mw-verify-resend">Didn't get the code? <button type="button" onClick={() => setNotice("Resending a code is not supported by the current backend. Please check your email for the verification link.")}>Resend email</button></p></div></AuthShell>;
}

function VerifyEmail() {
  const [message, setMessage] = useState("Verifying your email address…"); const [ok, setOk] = useState(false); const [failed, setFailed] = useState(false);
  // Tokens are single-use; React StrictMode runs effects twice in development, so only send the request once.
  const started = useRef(false);
  useEffect(() => {
    if (started.current) return; started.current = true;
    const token = new URLSearchParams(window.location.search).get("token");
    if (!token) { setFailed(true); setMessage("This verification link is missing its token."); return; }
    request(`/verify-email?token=${encodeURIComponent(token)}`, undefined, "GET")
      .then(() => { setOk(true); setMessage("Your email is verified. Your account is now active, so you can sign in."); })
      .catch(err => { setFailed(true); setMessage(err instanceof Error ? err.message : "This link may have expired."); });
  }, []);
  return <AuthShell variant="recovery"><div className="mw-recovery-wrap"><span className="mw-auth-kicker">EMAIL VERIFICATION</span><h1>{ok ? "You're all set" : failed ? "We couldn't verify your email" : "Confirming your email"}</h1><p>{message}</p>{ok && <Link className="mw-primary-button" href="/sign-in">Sign in →</Link>}</div></AuthShell>;
}

function StartSignUp() {
  return <AuthShell variant="signup"><div className="mw-recovery-wrap"><span className="mw-auth-kicker">GET STARTED</span><h1>Start with your email</h1><p>Enter your email and a password first, then choose your role and complete your profile.</p><Link className="mw-primary-button" href="/sign-up">Create account →</Link></div></AuthShell>;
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
  if (path === "/patient-sign-up-complete") return <SignupComplete />;
  if (path === "/therapist-verification-pending") return <SignupComplete therapist />;
  if (path === "/therapist-verification-approved") return <SignupComplete therapist approved />;
  if (path === "/therapist-verification-needs-attention") return <SignupComplete therapist attention />;
  if (path === "/sign-in") return <SignIn />;
  if (path === "/forgot-password") return <ForgotPassword />;
  if (path === "/reset-password") return <ResetPassword />;
  if (path === "/verify-email") return <VerifyEmail />;
  if (path === "/email-verification") return <EmailVerificationScreen />;
  if (path === "/verify-code") return <VerifyCodeScreen />;
  return null;
}
