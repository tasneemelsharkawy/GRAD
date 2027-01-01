import { useState } from "react";
import type { FormEvent } from "react";
import { api, errorMessage } from "../lib/api";
import { useAuth } from "../lib/auth";
import "../styles/support.css";
import { tr } from "../lib/i18n";

const TOPICS = ["General question", "Account help", "For therapists", "Privacy", "Other"];

/** Support page (Figma "Support" and "Crisis support"): crisis guidance and a contact form. */
export default function Support() {
  const { user } = useAuth();
  const [name, setName] = useState(user ? `${user.firstName} ${user.lastName}` : "");
  const [email, setEmail] = useState(user?.email ?? "");
  const [topic, setTopic] = useState(TOPICS[0]!);
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false); const [error, setError] = useState(""); const [sent, setSent] = useState(false);
  async function submit(event: FormEvent) {
    event.preventDefault(); setError("");
    if (name.trim().length < 2) { setError(tr("Enter your name.")); return; }
    if (!/^\S+@\S+\.\S+$/.test(email.trim())) { setError(tr("Enter a valid email address.")); return; }
    if (message.trim().length < 10) { setError(tr("Write at least 10 characters.")); return; }
    setBusy(true);
    try { await api("/contact", { body: { name: name.trim(), email: email.trim(), topic, message: message.trim() } }); setSent(true); }
    catch (err) { setError(errorMessage(err)); } finally { setBusy(false); }
  }
  return (
    <div className="support">
      <header className="support__intro">
        <span className="support__kicker">{tr("DISCOVER MINDSCENE")}</span>
        <h1 className="display">{tr("Support")}</h1>
        <p className="lead">{tr("Our team is here to help you with your account and with using MindScene.")}</p>
      </header>
      <div className="support__grid">
        <section className="support__crisis" aria-labelledby="crisis-title">
          <h2 id="crisis-title">{tr("In crisis or in danger?")}</h2>
          <p>{tr("MindScene is not an emergency service and this form is not monitored around the clock.")}</p>
          <ul>
            <li>{tr("If you or someone else is in immediate danger, call your local emergency number now (for example 122 in Egypt, 112 in the EU, 911 in the US).")}</li>
            <li>{tr("If you are thinking about harming yourself, contact a crisis line in your country or go to the nearest emergency department.")}</li>
            <li>{tr("If you have a therapist, let them know how you are feeling.")}</li>
          </ul>
          <a className="button button--ghost" href="https://findahelpline.com" target="_blank" rel="noreferrer">{tr("Find a crisis line near me")}</a>
        </section>
        <section className="support__form-card" aria-labelledby="contact-title">
          <h2 id="contact-title">{tr("Contact us")}</h2>
          {sent ? (
            <div className="support__sent" role="status"><strong>{tr("Thanks, your message was received.")}</strong><p>{tr("We'll reply to {0} as soon as we can.", [email])}</p></div>
          ) : (
            <form onSubmit={submit} noValidate>
              <label><span>{tr("Name")}</span><input value={name} onChange={(e) => setName(e.target.value)} autoComplete="name" required /></label>
              <label><span>{tr("Email")}</span><input type="email" value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="email" required /></label>
              <label><span>{tr("Topic")}</span><select value={topic} onChange={(e) => setTopic(e.target.value)}>{TOPICS.map((t) => <option key={t} value={t}>{tr(t)}</option>)}</select></label>
              <label><span>{tr("Message")}</span><textarea rows={5} value={message} maxLength={3000} onChange={(e) => setMessage(e.target.value)} required /></label>
              <p className="support__note">{tr("Please don't include medical details here. For anything about your therapy, talk to your therapist.")}</p>
              <p className="support__note"><a href="/privacy" target="_blank" rel="noopener">{tr("Privacy Policy")}</a> · <a href="/terms" target="_blank" rel="noopener">{tr("Terms of Use")}</a></p>
              {error && <div className="support__error" role="alert">{error}</div>}
              <button className="button button--primary" disabled={busy}>{busy ? tr("Sending…") : tr("Send message")}</button>
            </form>
          )}
        </section>
      </div>
    </div>
  );
}
