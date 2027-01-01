import nodemailer from "nodemailer";
import { log } from "../lib/logger.js";

/*
 * The emails MindScene sends: confirm an address, reset a password, and tell somebody that their two-step sign-in was reset.
 *
 * An email can be read by others and lies around for years, so it never says anything about therapy, and it repeats
 * nothing that a person typed: a "name" with an advert in it could otherwise be sent to strangers from our address.
 * We don't know the reader's language before they sign in, so every email is in Arabic and English.
 *
 * Without SMTP_URL, development prints the links to the console, and production doesn't start (checkMailSettings).
 */
const FRONTEND_URL = () => (process.env.FRONTEND_URL || "http://localhost:5173").replace(/\/$/, "");
const isProduction = () => process.env.NODE_ENV === "production";

/** Called at the start. Without email nobody could confirm a new account, and people would find out one by one. */
export function checkMailSettings() {
  if (!isProduction()) return;
  const missing = ["SMTP_URL", "MAIL_FROM", "FRONTEND_URL"].filter((name) => !process.env[name]?.trim());
  if (missing.length) throw new Error(`Email can't be sent: set ${missing.join(", ")} (see .env.example)`);
}

const transport = () => {
  const url = new URL(process.env.SMTP_URL!);
  const local = ["localhost", "127.0.0.1"].includes(url.hostname);
  return nodemailer.createTransport({
    host: url.hostname, secure: url.protocol === "smtps:", port: Number(url.port) || (url.protocol === "smtps:" ? 465 : 587),
    requireTLS: url.protocol !== "smtps:" && !local, // a link that opens an account never travels unencrypted
    ...(url.username ? { auth: { user: decodeURIComponent(url.username), pass: decodeURIComponent(url.password) } } : {}),
    connectionTimeout: 10_000, greetingTimeout: 10_000, socketTimeout: 20_000, disableFileAccess: true, disableUrlAccess: true,
  });
};

type Mail = { kind: string; subject: string; en: string[]; ar: string[]; link?: { url: string; en: string; ar: string } };

/**
 * Sends in the background and never fails the request: a slow mail server must not hold up the page, and how long an
 * answer takes must not reveal whether an address has an account. A failure is logged as an alert, without the address.
 */
async function deliver(to: string, mail: Mail) {
  if (!process.env.SMTP_URL) {
    if (!isProduction()) console.log(`\n[dev email] ${mail.subject} for ${to}:\n  ${mail.link?.url ?? mail.en.join(" ")}\n`);
    return;
  }
  const paragraph = (text: string) => `<p>${text}</p>`;
  const button = (text: string) => (mail.link ? `<p><a href="${mail.link.url}">${text}</a></p>` : "");
  try {
    await transport().sendMail({
      from: process.env.MAIL_FROM, to, subject: mail.subject,
      text: [...mail.en, mail.link?.url, "----", ...mail.ar, mail.link?.url].filter(Boolean).join("\n\n"),
      html: `<div dir="ltr" lang="en">${mail.en.map(paragraph).join("")}${button(mail.link?.en ?? "")}</div><hr><div dir="rtl" lang="ar">${mail.ar.map(paragraph).join("")}${button(mail.link?.ar ?? "")}</div>`,
    });
    log("info", "email.sent", { kind: mail.kind });
  } catch (error) {
    // The message of a mail server can repeat the address, so only its code is logged.
    const { code, responseCode } = error as { code?: string; responseCode?: number };
    log("error", "email.failed", { alert: true, kind: mail.kind, code: code ?? null, responseCode: responseCode ?? null });
  }
}

const verificationUrl = (token: string) => `${FRONTEND_URL()}/verify-email?token=${encodeURIComponent(token)}`;

/**
 * Development without a mail server: the confirmation link goes back to the page so it can be clicked there.
 * Never in production (and production doesn't start without SMTP_URL anyway).
 */
export const devVerificationUrl = (token: string) => (!isProduction() && !process.env.SMTP_URL ? verificationUrl(token) : undefined);

export const sendVerificationEmail = (email: string, token: string) => deliver(email, {
  kind: "verify", subject: "MindScene: confirm your email / تأكيد بريدك الإلكتروني",
  en: ["Hello,", "Please confirm your email address to activate your MindScene account. The link works for 24 hours.", "If you didn't create an account, ignore this email."],
  ar: ["مرحبًا،", "يرجى تأكيد بريدك الإلكتروني لتفعيل حسابك في MindScene. الرابط صالح لمدة 24 ساعة.", "إذا لم تنشئ حسابًا، فتجاهل هذه الرسالة."],
  link: { url: verificationUrl(token), en: "Confirm my email", ar: "تأكيد بريدي الإلكتروني" },
});

export const sendPasswordResetEmail = (email: string, token: string) => deliver(email, {
  kind: "reset", subject: "MindScene: reset your password / إعادة تعيين كلمة المرور",
  en: ["Hello,", "Use this link to choose a new password. It works once, for one hour.", "If you didn't ask for this, ignore this email. Your password stays as it is."],
  ar: ["مرحبًا،", "استخدم هذا الرابط لاختيار كلمة مرور جديدة. يعمل مرة واحدة ولمدة ساعة.", "إذا لم تطلب ذلك، فتجاهل هذه الرسالة. ستبقى كلمة مرورك كما هي."],
  link: { url: `${FRONTEND_URL()}/reset-password?token=${encodeURIComponent(token)}`, en: "Choose a new password", ar: "اختيار كلمة مرور جديدة" },
});

export const sendTwoFactorResetEmail = (email: string) => deliver(email, {
  kind: "two_factor_reset", subject: "MindScene: two-step sign-in was reset / تمت إعادة ضبط تسجيل الدخول بخطوتين",
  en: ["Hello,", "An administrator reset the two-step sign-in of your MindScene account and signed you out everywhere. Sign in with your password and set it up again now.", "If you didn't ask for this, change your password and tell your administrator at once."],
  ar: ["مرحبًا،", "أعاد أحد المسؤولين ضبط تسجيل الدخول بخطوتين لحسابك في MindScene وأنهى جلساتك على كل الأجهزة. سجّل الدخول بكلمة مرورك وأعد إعداده الآن.", "إذا لم تطلب ذلك، فغيّر كلمة مرورك وأبلغ المسؤول فورًا."],
});

export const sendAccountPausedEmail = (email: string) => deliver(email, {
  kind: "account_paused", subject: "MindScene: your account is paused / تم إيقاف حسابك مؤقتًا",
  en: ["Hello,", "An administrator has paused your MindScene account. You can't sign in at the moment.", "To find out why and what you can do, write to us on the Support page."],
  ar: ["مرحبًا،", "أوقف أحد المسؤولين حسابك في MindScene مؤقتًا. لا يمكنك تسجيل الدخول في الوقت الحالي.", "لمعرفة السبب وما يمكنك فعله، راسلنا من صفحة الدعم."],
  link: { url: `${FRONTEND_URL()}/support`, en: "Contact support", ar: "تواصل مع الدعم" },
});

export const sendDataDeletedEmail = (email: string) => deliver(email, {
  kind: "data_deleted", subject: "MindScene: your account was deleted / تم حذف حسابك",
  en: ["Hello,", "As you asked, your MindScene account and the data in it were deleted. This can't be undone.", "Copies in our encrypted backups disappear when the backups are replaced."],
  ar: ["مرحبًا،", "بناءً على طلبك، تم حذف حسابك في MindScene والبيانات الموجودة فيه. لا يمكن التراجع عن ذلك.", "تختفي النسخ الموجودة في نسخنا الاحتياطية المشفرة عند استبدال تلك النسخ."],
});
