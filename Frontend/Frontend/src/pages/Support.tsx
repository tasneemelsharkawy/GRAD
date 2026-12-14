import { useState } from "react";
import type { FormEvent } from "react";
import { api, errorMessage } from "../lib/api";
import { useAuth } from "../lib/auth";
import "../styles/support.css";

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
    if (name.trim().length < 2) { setError("Enter your name."); return; }
    if (!/^\S+@\S+\.\S+$/.test(email.trim())) { setError("Enter a valid email address."); return; }
    if (message.trim().length < 10) { setError("Write at least 10 characters."); return; }
    setBusy(true);
    try { await api("/contact", { body: { name: name.trim(), email: email.trim(), topic, message: message.trim() } }); setSent(true); }
    catch (err) { setError(errorMessage(err)); } finally { setBusy(false); }
  }
  return (
    <div className="support">
      <header className="support__intro">
        <span className="support__kicker">DISCOVER MINDWELL</span>
        <h1 className="display">Support</h1>
        <p className="lead">Our team is here to help you with your account and with using MindWell.</p>
      </header>
      <div className="support__grid">
        <section className="support__crisis" aria-labelledby="crisis-title">
          <h2 id="crisis-title">In crisis or in danger?</h2>
          <p>MindWell is not an emergency service and this form is not monitored around the clock.</p>
          <ul>
            <li>If you or someone else is in immediate danger, call your local emergency number now (for example 122 in Egypt, 112 in the EU, 911 in the US).</li>
            <li>If you are thinking about harming yourself, contact a crisis line in your country or go to the nearest emergency department.</li>
            <li>If you have a therapist, let them know how you are feeling.</li>
          </ul>
          <a className="button button--ghost" href="https://findahelpline.com" target="_blank" rel="noreferrer">Find a crisis line near me</a>
        </section>
        <section className="support__form-card" aria-labelledby="contact-title">
          <h2 id="contact-title">Contact us</h2>
          {sent ? (
            <div className="support__sent" role="status"><strong>Thanks, your message was received.</strong><p>We'll reply to {email} as soon as we can.</p></div>
          ) : (
            <form onSubmit={submit} noValidate>
              <label><span>Name</span><input value={name} onChange={(e) => setName(e.target.value)} autoComplete="name" required /></label>
              <label><span>Email</span><input type="email" value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="email" required /></label>
              <label><span>Topic</span><select value={topic} onChange={(e) => setTopic(e.target.value)}>{TOPICS.map((t) => <option key={t}>{t}</option>)}</select></label>
              <label><span>Message</span><textarea rows={5} value={message} maxLength={3000} onChange={(e) => setMessage(e.target.value)} required /></label>
              <p className="support__note">Please don't include medical details here. For anything about your therapy, talk to your therapist.</p>
              {error && <div className="support__error" role="alert">{error}</div>}
              <button className="button button--primary" disabled={busy}>{busy ? "Sending…" : "Send message"}</button>
            </form>
          )}
        </section>
      </div>
    </div>
  );
}
