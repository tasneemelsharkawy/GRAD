import type { NotificationItem } from "./api";
import { locale, tr } from "./i18n";

/** The API stores the English text plus its type and values; the reader's language is built here. */
const TEXT: Record<string, [title: string, body: string]> = {
  "access.requested": ["New access request", "Dr. {name} asked to access your MindScene data."],
  "access.granted": ["Access granted", "{name} accepted your request."],
  "access.denied": ["Access denied", "Patient #{code} denied your request."],
  "access.revoked": ["Access removed", "{name} removed your access to their data. Their upcoming sessions were cancelled."],
  "verification.submitted": ["Therapist profile submitted", "A therapist submitted their profile for verification."],
  "verification.approved": ["Profile verified", "Your therapist profile has been approved. You can now add patients and schedule sessions."],
  "verification.rejected": ["Verification needs attention", "Your profile needs changes: {reason}"],
  "session.scheduled": ["New session scheduled", "{name} scheduled a session for {at}."],
  "session.rescheduled": ["Session rescheduled", "Your session with {name} moved to {at}."],
  "session.cancelled": ["Session cancelled", "{name} cancelled the session."],
  "session.unfinished": ["Session still open", "The session with {name} was never closed. Complete it to save its results."],
  "session.killed": ["Session stopped by an administrator", "An administrator used the emergency stop on one of your sessions."],
  "consent.withdrawn": ["Consent withdrawn", "{name} withdrew consent, so the session ended."],
  "session.access_ended": ["Session ended", "Your session ended because {name} is no longer your therapist on MindScene."],
  "therapist.unavailable": ["Your sessions were cancelled", "{name} is not available on MindScene at the moment. Your sessions with them were cancelled. Contact support if you need help."],
  "license.expiring": ["Your license runs out", "Your license is valid until {day}. Upload the new one under Verification. Without it you can't plan or start sessions after that day."],
  "license.expiring_admin": ["A license runs out", "The license of {name} is valid until {day}."],
  "license.renewed": ["New license to check", "A therapist uploaded a new license. Compare it and enter until when it is valid."],
  "license.checked": ["License checked", "An administrator checked your license."],
  "data.requested": ["A patient's request about their data", "Patient #{code} sent a request about their data. Answer it by {day}."],
  "data.completed": ["Your request is done", "Read the answer under Your data: {answer}"],
  "data.refused": ["Your request was not carried out", "Read the answer under Your data: {answer}"],
  "headset.revoked": ["Headset key revoked", "An administrator revoked the key of the headset in one of your sessions."],
  "safety.flagged": ["Session to look at", "Something happened in the session with {name} that you should look at before the next one."],
  "crisis.high_rating": ["Very high distress", "{name} rated their distress at {value} out of 100. This is not a diagnosis. Please contact them."],
  "auth.two_factor_reset": ["Two-step sign-in was reset", "An administrator reset your two-step sign-in. If you didn't ask for this, change your password and tell your administrator."],
  "session.summary": ["Session summary available", "{name} shared the summary of your session."],
  "feedback.received": ["Session feedback received", "{name} gave feedback on their session."],
  "homework.assigned": ["New practice task", "{name} gave you a practice task: {title}."],
  "homework.cancelled": ["Practice task cancelled", "You no longer need to do: {title}."],
  "homework.completed": ["Practice task completed", "{name} completed: {title}."],
};
const date = (iso: string) => new Date(iso).toLocaleString(locale(), { dateStyle: "medium", timeStyle: "short" });

export function notificationText(n: NotificationItem): { title: string; body: string } {
  const text = TEXT[n.type];
  const params = n.params ?? {};
  // Older notifications were stored without values; they keep their English sentence under a translated title.
  if (!text || (/\{\w+\}/.test(text[1]) && !Object.keys(params).length)) return { title: tr(text?.[0] ?? n.title), body: n.body.replace(/\d{4}-\d{2}-\d{2}T[\d:.]+Z/g, date) };
  return { title: tr(text[0]), body: tr(text[1], params.at ? { ...params, at: date(params.at) } : params) };
}
