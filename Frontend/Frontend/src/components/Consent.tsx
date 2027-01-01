import { useState } from "react";
import type { ReactNode } from "react";
import { AuthStars } from "./Atmosphere";
import LanguageToggle from "./LanguageToggle";
import ThemeToggle from "./ThemeToggle";
import { LEGAL_IS_DRAFT, LEGAL_VERSION } from "../legal/version";
import { api, errorMessage } from "../lib/api";
import type { SessionUser } from "../lib/api";
import { useAuth } from "../lib/auth";
import { getLang, tr } from "../lib/i18n";
import "../styles/auth.css";

export type Agreed = { terms?: boolean; privacy?: boolean; healthData?: boolean };
export const agreedToAll = (agreed: Agreed, patient: boolean) => Boolean(agreed.terms && agreed.privacy && (!patient || agreed.healthData));
/** What the server stores: also the version and the language of the texts that were shown. */
export const consentBody = (patient: boolean) => ({ version: LEGAL_VERSION, language: getLang(), terms: true, privacy: true, ...(patient ? { healthData: true } : {}) });
export const MISSING_CONSENT = "Read and tick every required box to continue.";

// A new tab, so that nobody loses the answers they have already given.
const Read = ({ href, children }: { href: string; children: ReactNode }) => <a href={href} target="_blank" rel="noopener">{children}</a>;

/** The boxes somebody ticks. None is ticked beforehand, and health data has one of its own. */
export function ConsentBoxes({ patient, agreed, onChange, children }: { patient: boolean; agreed: Agreed; onChange: (patch: Agreed) => void; children?: ReactNode }) {
  const box = (key: keyof Agreed, title: string, details: ReactNode) => (
    <label><input type="checkbox" checked={Boolean(agreed[key])} onChange={(e) => onChange({ [key]: e.target.checked })} required /><span><strong>{title}</strong><small>{tr("Required")} · {details}</small></span></label>
  );
  return (
    <div className="mw-consent-list">
      {LEGAL_IS_DRAFT && <p className="mw-consent-draft" role="note">{tr("The texts are still a draft. Use made-up data only.")}</p>}
      {box("terms", tr("I have read the Terms of Use and agree to them"), <Read href="/terms">{tr("Read the Terms of Use")}</Read>)}
      {box("privacy", tr("I have read the Privacy Policy and agree to it"), <Read href="/privacy">{tr("Read the Privacy Policy")}</Read>)}
      {patient && box("healthData", tr("I agree that MindScene stores and uses my health data for my therapy"), <>{tr("This includes mental-health data: sessions, distress ratings, exercises and notes. Only therapists you accept can see it.")}{" "}<Read href="/privacy#what">{tr("What exactly?")}</Read></>)}
      {children}
      {patient && <p>{tr("You can take this back at any time, without giving a reason.")}{" "}<Read href="/privacy#rights">{tr("How?")}</Read></p>}
    </div>
  );
}

/** Asked once of everybody who hasn't agreed to the current texts: older accounts, and all accounts after a change. */
export function ConsentGate({ user, foot }: { user: SessionUser; foot: ReactNode }) {
  const { refresh } = useAuth();
  const patient = user.role === "PATIENT";
  const [agreed, setAgreed] = useState<Agreed>({});
  const [busy, setBusy] = useState(false); const [error, setError] = useState("");
  const send = async () => {
    if (!agreedToAll(agreed, patient)) { setError(tr(MISSING_CONSENT)); return; }
    setBusy(true); setError("");
    try { await api("/auth/consent", { body: consentBody(patient) }); await refresh(); }
    catch (err) { setError(errorMessage(err)); } finally { setBusy(false); }
  };
  return (
    <div className="th-page th-page--no-nav"><AuthStars /><div className="th-floating-toggle"><LanguageToggle /><ThemeToggle compact /></div>
      <div className="th-main"><div className="th-narrow th-narrow--wide mw-consent-gate">
        <header className="th-heading"><span className="th-kicker">{tr("BEFORE YOU CONTINUE")}</span><h1>{tr("Your data, your choice")}</h1><p>{tr("Please read our terms and privacy policy, then choose whether you agree.")}</p></header>
        <ConsentBoxes patient={patient} agreed={agreed} onChange={(patch) => { setError(""); setAgreed((old) => ({ ...old, ...patch })); }} />
        {error && <div className="mw-message is-error" role="alert">{error}</div>}
        <button type="button" className="mw-primary-button" disabled={busy} onClick={() => void send()}>{busy ? tr("Saving…") : tr("Agree and continue")}</button>
        {foot}
      </div></div>
    </div>
  );
}
