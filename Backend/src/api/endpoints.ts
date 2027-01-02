import { z } from "zod";
import * as admin from "../routes/admin.routes.js";
import * as clinical from "../routes/clinical.routes.js";
import * as contact from "../routes/contact.routes.js";
import * as dataRequests from "../routes/dataRequests.routes.js";
import * as homework from "../routes/homework.routes.js";
import * as links from "../routes/links.routes.js";
import * as profile from "../routes/profile.routes.js";
import * as safety from "../routes/safety.routes.js";
import * as sessions from "../routes/sessions.routes.js";
import * as twoFactor from "../routes/twoFactor.routes.js";
import { consentSchema } from "../services/consent.js";
import { signupDocumentSchema } from "../services/therapistDocuments.js";
import * as vr from "../routes/vr.routes.js";
import { changePasswordSchema, forgotPasswordSchema, loginSchema, registerSchema, resetPasswordSchema, verifyEmailSchema } from "../validators/auth.validator.js";

/*
 * What can't be read from the running app: what each route is for, what it answers and which errors are its own.
 * A route without an entry here fails `npm run check:api`. An answer with a field that isn't listed fails the API tests,
 * which also catches a field that reaches somebody who should not see it.
 */
export type Endpoint = {
  group: string; summary: string; answer: z.ZodType; body?: z.ZodType; query?: z.ZodType;
  /** The status of a success when it isn't 200, and the content type when it isn't JSON. */
  status?: number; type?: string;
  /** Error code -> HTTP status, on top of the ones every route of its kind has (see commonErrors). */
  errors?: Record<string, string>;
};

/* ---------------------------------- answers ---------------------------------- */

const id = z.string();
const text = z.string();
const textOrNull = z.string().nullable();
const num = z.number();
const numOrNull = z.number().nullable();
const time = z.iso.datetime();
const timeOrNull = time.nullable();
const flag = z.boolean();
const obj = z.strictObject;
/** Content the clinical services own (levels, factors, facts). Its shape is documented where it is calculated. */
const details = z.looseObject({});
const list = z.array;
const message = obj({ message: text });
const done = obj({ ok: z.literal(true) });

const person = obj({ id, name: text });
const sceneName = obj({ slug: text, name: text });
const parameter = z.looseObject({ key: text, label: text, type: z.enum(["number", "boolean", "enum"]) });
const config = z.record(z.string(), z.union([z.number(), z.boolean(), z.string()]));
const scene = obj({ id, slug: text, name: text, category: text, summary: text, description: text, therapeuticPurpose: text, headsetAvailable: flag, parameters: list(parameter) });
const verification = z.enum(["INCOMPLETE", "PENDING_REVIEW", "APPROVED", "REJECTED"]);
const role = z.enum(["PATIENT", "THERAPIST", "ADMIN"]);
const vrStatus = z.enum(["NOT_CONNECTED", "WAITING", "CONNECTED", "DISCONNECTED"]);
const sessionStatus = z.enum(["SCHEDULED", "IN_PROGRESS", "COMPLETED", "CANCELLED"]);
const endReason = z.enum(["KILL_SWITCH", "CONSENT_WITHDRAWN", "ACCESS_ENDED"]).nullable();

const user = obj({
  id, email: text, firstName: text, lastName: text, phone: textOrNull, role, accountStatus: text, createdAt: time,
  consentNeeded: flag, twoFactor: obj({ enabled: flag, required: flag }).optional(), therapistVerificationStatus: verification.optional(), professionalTitle: textOrNull.optional(), patientCode: text.optional(),
});
const feedback = obj({ pace: text, note: textOrNull, at: time }).nullable();
const sessionBase = {
  id, status: sessionStatus, scheduledAt: time, plannedMinutes: num, startedAt: timeOrNull, endedAt: timeOrNull, cancelledAt: timeOrNull, cancelReason: textOrNull, endReason,
  scene: obj({ id, slug: text, name: text, category: text }).nullable(), therapist: obj({ id, name: text, professionalTitle: textOrNull }), feedback,
};
const patientSession = obj({ ...sessionBase, summary: obj({ durationMinutes: numOrNull, anxietyBefore: numOrNull, anxietyAfter: numOrNull, anxietyPeak: numOrNull }).nullable() });
const therapistSession = obj({
  ...sessionBase, patient: obj({ id, name: text, patientCode: textOrNull }), goal: textOrNull, sceneConfig: config.nullable(), sceneParameters: list(parameter),
  checklist: obj({ consent: flag, healthScreening: flag, stopSignal: flag }), anxietyBefore: numOrNull, anxietyPeak: numOrNull, anxietyAfter: numOrNull, notes: textOrNull, realWaterTest: textOrNull,
  nextStep: textOrNull, observation: textOrNull, authorizedLevel: numOrNull, hasResults: flag, needsReview: flag, summaryShared: flag, durationMinutes: numOrNull,
  vr: obj({ status: vrStatus, pairingExpiresAt: timeOrNull, connectedAt: timeOrNull, lastSeenAt: timeOrNull, deviceName: textOrNull, clientState: textOrNull, therapistConnected: flag, streamAvailable: flag }),
});
const session = z.union([therapistSession, patientSession]);
const oneSession = obj({ session });
const ownSession = obj({ session: therapistSession });
const stopped = obj({ ended: flag, status: sessionStatus, endReason, headsetReachable: flag, expiredCommands: num, session: session.optional() });
const event = obj({ id, sessionId: id, source: z.enum(["THERAPIST", "VR_CLIENT", "SYSTEM"]), type: text, payload: z.unknown(), dedupeKey: textOrNull, createdAt: time });
const command = obj({
  id, origin: z.enum(["THERAPIST", "AI_ASSISTANT"]), instruction: textOrNull, changes: list(obj({ parameter: text, value: z.unknown(), previous: z.unknown(), harder: flag.optional() })),
  status: z.enum(["PROPOSED", "APPROVED", "REJECTED", "DELIVERED", "UNCONFIRMED", "APPLIED", "FAILED", "EXPIRED"]), createdAt: time, approvedAt: timeOrNull, deliveredAt: timeOrNull, completedAt: timeOrNull, failureReason: textOrNull,
  expiresInSeconds: num.optional(),
});
const oneCommand = obj({ command });
const recommendation = obj({
  id, status: text, engine: text, direction: text, currentLevel: numOrNull, proposedLevel: numOrNull, approvedLevel: numOrNull, changes: z.unknown(), factors: z.unknown(), finalChanges: z.unknown(), decisionNote: textOrNull, overrideReason: textOrNull,
  decidedAt: timeOrNull, createdAt: time, appliedSessionId: textOrNull, patient: person, scene: obj({ id, slug: text, name: text, parameters: list(parameter) }), sourceSession: obj({ id, endedAt: timeOrNull }).nullable(), baseConfig: config,
});
const report = obj({
  id, sessionId: id, language: z.enum(["en", "ar"]), engine: text, rulesVersion: textOrNull, facts: details, sections: z.record(z.string(), z.string()), status: z.enum(["DRAFT", "APPROVED"]),
  editedAt: timeOrNull, approvedAt: timeOrNull, approvedById: textOrNull, createdAt: time, updatedAt: time,
});
const task = obj({
  id, patientId: id, sessionId: textOrNull, category: text, title: text, instructions: text, dueAt: timeOrNull, status: text, overdue: flag, expectation: textOrNull, preSuds: numOrNull, startedAt: timeOrNull,
  actualOutcome: textOrNull, postSuds: numOrNull, completedAt: timeOrNull, createdAt: time, therapistName: text.optional(),
});
const oneTask = obj({ task });
const gateRule = obj({ maxEndSuds: num, maxPeakSuds: num, minStageSeconds: num, minSuccessfulVisits: num, maxStopRequests: num, maxLevelJump: num, levelCeiling: numOrNull, isDefault: flag });
const document = z.looseObject({ id, documentType: text, fileName: text });
const suggestions = obj({ engine: text, profile: details.nullable(), basis: z.unknown(), suggestions: list(details), heldBack: list(details) });
const dataRequest = obj({ id, kind: text, status: text, note: textOrNull, answer: textOrNull, createdAt: time, dueAt: time, closedAt: timeOrNull });
const linkStatus = z.enum(["PENDING", "ACTIVE", "DECLINED", "CANCELLED", "ENDED"]);
const ownProfile = obj({
  user: obj({ id, email: text, firstName: text, lastName: text, phone: textOrNull, role, createdAt: time }),
  patient: obj({ patientCode: text, gender: textOrNull, dateOfBirth: textOrNull, supportPreferences: list(text), shareDataWithTherapist: flag, exposurePreferences: details.nullable() }).optional(),
  therapist: obj({
    professionalTitle: textOrNull, specialization: textOrNull, licenseNumber: textOrNull, bio: textOrNull, gender: textOrNull, dateOfBirth: textOrNull, hasVrHeadset: flag.nullable(), clinicAddress: textOrNull,
    verificationStatus: verification, submittedAt: timeOrNull, approvedAt: timeOrNull, licenseExpiresAt: textOrNull, licenseCheckedAt: timeOrNull, licenseExpired: flag, canRenewLicense: flag, supervisorName: textOrNull, supervisorLicenseNumber: textOrNull, documents: list(document), latestReview: details.nullable(),
  }).optional(),
});
const vrSession = z.looseObject({ sessionId: id, status: sessionStatus, plannedMinutes: num });
const reason = obj({ code: text, text, params: z.record(z.string(), z.union([z.string(), z.number()])).optional() });
const flags = obj({ flags: list(obj({ key: text, label: text, description: text, ready: flag, enabled: flag, reason: textOrNull, updatedAt: timeOrNull, updatedBy: textOrNull })) });
const recoveryCodes = obj({ recoveryCodes: list(text) });
const dashboard = z.union([
  obj({
    verificationStatus: verification, stats: obj({ sessionsToday: num, activePatients: num, pendingRequests: num, completedThisMonth: num }), approvals: obj({ recommendations: num, reports: num, commands: num, total: num }),
    patientProgress: list(details), unfinished: list(therapistSession), today: list(therapistSession), upcoming: list(therapistSession),
  }),
  obj({ patientCode: textOrNull, pendingRequests: num, activeTherapists: num, homework: list(details), upcoming: list(patientSession), recent: list(patientSession), progress: details }),
]);

/* ---------------------------------- groups ---------------------------------- */

const inGroup = (group: string, entries: Record<string, Omit<Endpoint, "group">>) => Object.fromEntries(Object.entries(entries).map(([k, e]) => [k, { group, ...e }]));
const SCENE = { NO_SCENE: "400", INVALID_SCENE_CONFIG: "400", SCENE_NOT_IN_HEADSET: "409" };
const STATUS = { INVALID_STATUS: "409" };

export const ENDPOINTS: Record<string, Endpoint> = {
  ...inGroup("Service", {
    "GET /health": { summary: "The process answers. For the program that restarts it.", answer: obj({ status: z.literal("ok") }) },
    "GET /ready": { summary: "The database and the messaging work too (503 when they don't). For the load balancer.", answer: obj({ status: z.enum(["ready", "not_ready"]), database: flag, messaging: flag }) },
  }),
  ...inGroup("Signing in", {
    "GET /api/auth": { summary: "Says that the module is there.", answer: details },
    "POST /api/auth/register": { summary: "Create a patient or therapist account and send a verification link. `consent` holds what the person agreed to, `profile` the sign-up answers with the date of birth. Everybody must be 18 or older. In development without SMTP_URL the answer also carries `devVerificationUrl`; for a therapist it carries `documentsTicket` for POST /api/auth/signup-documents.", body: registerSchema, status: 201, answer: z.looseObject({ message: text }), errors: { EMAIL_EXISTS: "409", LICENSE_EXISTS: "409", CONSENT_OUTDATED: "409", CONSENT_REQUIRED: "400" } },
    "POST /api/auth/consent": { summary: "Agree to the current terms and privacy policy, and as a patient to the use of health data. The website asks when `consentNeeded` is true: for accounts from before, and after the texts changed.", body: consentSchema, answer: obj({ consentNeeded: flag }), errors: { CONSENT_OUTDATED: "409", CONSENT_REQUIRED: "400" } },
    "POST /api/auth/email-available": { summary: "Tells the first sign-up screen whether an account exists.", body: forgotPasswordSchema, answer: obj({ available: flag }) },
    "GET /api/auth/verify-email": { summary: "Activate the account with the link from the email.", query: verifyEmailSchema, answer: z.looseObject({ message: text }) },
    "POST /api/auth/signup-documents": { summary: "During sign-up only: a new therapist sends the license and the national ID as base64 PDF, PNG or JPG up to 5 MB, with the `documentsTicket` from the register answer. With both, and a license number, the profile goes to review.", body: signupDocumentSchema, status: 201, answer: obj({ document, submitted: z.boolean() }), errors: { UNSUPPORTED_FILE: "400", EMPTY_FILE: "400", SIGNUP_DOCUMENTS_CLOSED: "403" } },
    "POST /api/auth/resend-verification": { summary: "Sends the verification link again. The answer is the same whether or not the address has an account. In development without SMTP_URL it also carries `devVerificationUrl` for a waiting account.", body: forgotPasswordSchema, answer: obj({ message: text, devVerificationUrl: text.optional() }) },
    "POST /api/auth/login": { summary: "Sets the session cookie. With two-step sign-in on, answers `twoFactorRequired` and a ticket instead, and sets nothing. 5 failed attempts per 15 minutes for one account at one address, and 50 for one address.", body: loginSchema, answer: z.union([obj({ twoFactorRequired: z.literal(true), ticket: text }), z.looseObject({ message: text, user: details })]), errors: { ACCOUNT_SUSPENDED: "403", EMAIL_NOT_VERIFIED: "403" } },
    "POST /api/auth/logout": { summary: "Clears the cookie and ends every session of this user.", answer: message },
    "GET /api/auth/me": { summary: "The current user.", answer: obj({ user }) },
    "GET /api/auth/session": { summary: "The current user, or `{ \"user\": null }` when nobody is signed in.", answer: obj({ user: user.nullable() }), errors: { UNAUTHENTICATED: "401", ACCOUNT_SUSPENDED: "403" } },
    "POST /api/auth/change-password": { summary: "Signs out the other devices.", body: changePasswordSchema, answer: message, errors: { WRONG_PASSWORD: "400" } },
    "POST /api/auth/forgot-password": { summary: "Sends a reset link. The answer is the same whether or not the address has an account.", body: forgotPasswordSchema, answer: message },
    "POST /api/auth/reset-password": { summary: "Sets a new password with the link from the email.", body: resetPasswordSchema, answer: message },
    "GET /api/auth/protected": { summary: "Only shows that the role check works.", answer: details },
    "POST /api/auth/2fa/verify": { summary: "The second step: the ticket from `/login` and a code from the app, or a recovery code. Sets the session cookie. 5 wrong codes per account per 15 minutes.", body: twoFactor.postVerifyBody, answer: obj({ message: text, recoveryCodesLeft: num }), errors: { WRONG_CODE: "400", TICKET_EXPIRED: "401" } },
    "POST /api/auth/2fa/setup": { summary: "Makes a secret for the authenticator app. Counts only after `/enable`.", body: twoFactor.postSetupBody, answer: obj({ secret: text, uri: text }), errors: { WRONG_PASSWORD: "400", ALREADY_ON: "409" } },
    "POST /api/auth/2fa/enable": { summary: "Turns two-step sign-in on with a first code. Answers the recovery codes, once.", body: twoFactor.postEnableBody, answer: recoveryCodes, errors: { WRONG_CODE: "400" } },
    "POST /api/auth/2fa/disable": { summary: "Turns it off, where it isn't required.", body: twoFactor.postDisableBody, answer: done, errors: { WRONG_CODE: "400", WRONG_PASSWORD: "400", TWO_FACTOR_REQUIRED: "409" } },
    "POST /api/auth/2fa/recovery-codes": { summary: "New recovery codes. The old ones stop working.", body: twoFactor.postRecoveryCodesBody, answer: recoveryCodes, errors: { WRONG_CODE: "400", WRONG_PASSWORD: "400" } },
  }),
  ...inGroup("Profiles", {
    "GET /api/profile": { summary: "The user with the patient profile (and patient code) or the therapist profile (and documents, verification status, latest review).", answer: ownProfile },
    "PATCH /api/profile": { summary: "Edit name, phone and the fields of the role. The email address can't be changed yet.", body: z.union([profile.patientUpdate, profile.therapistUpdate, profile.patchProfileBody]), answer: ownProfile, errors: { LICENSE_EXISTS: "409", LICENSE_LOCKED: "403" } },
    "POST /api/therapist/documents": { summary: "Upload a PDF, PNG or JPG up to 5 MB as base64; the content is checked. Only while the profile can be edited. An approved therapist can send a new license when the old one runs out within 60 days or was never checked.", body: profile.uploadSchema, status: 201, answer: obj({ document }), errors: { UNSUPPORTED_FILE: "400", EMPTY_FILE: "400", DOCUMENTS_LOCKED: "403" } },
    "GET /api/therapist/documents/:id/file": { summary: "Download a document: the owner or an administrator.", answer: text, type: "application/octet-stream" },
    "DELETE /api/therapist/documents/:id": { summary: "Remove a document while the profile can be edited.", answer: message, errors: { DOCUMENTS_LOCKED: "409" } },
    "POST /api/therapist/verification/submit": { summary: "Ask for review. Needs title, specialization, license number and a license document. A degree is not enough.", answer: ownProfile, errors: { PROFILE_INCOMPLETE: "400", ALREADY_SUBMITTED: "409" } },
  }),
  ...inGroup("Patients and therapists", {
    "GET /api/therapist/patients": { summary: "Pending and active patients. Names only after the patient accepted.", answer: obj({ patients: list(obj({ linkId: id, status: linkStatus, requestedAt: time, patientId: textOrNull, patientCode: textOrNull, name: textOrNull, nextSession: obj({ scheduledAt: time, sceneName: textOrNull }).nullable(), lastSessionAt: timeOrNull, completedSessions: num })) }) },
    "POST /api/therapist/patients/requests": { summary: "Ask a patient for access with their 9-digit code. The patient is notified.", body: links.postPatientsRequestsBody, status: 201, answer: obj({ link: obj({ linkId: id, status: linkStatus, patientCode: text, requestedAt: time }) }), errors: { LICENSE_EXPIRED: "403", PATIENT_NOT_FOUND: "404", ALREADY_LINKED: "409", ALREADY_REQUESTED: "409" } },
    "GET /api/therapist/patients/requests/:linkId": { summary: "What became of a request.", answer: obj({ link: obj({ linkId: id, status: linkStatus, requestedAt: time, respondedAt: timeOrNull, patientCode: textOrNull, patientId: textOrNull, name: textOrNull }) }) },
    "DELETE /api/therapist/patients/requests/:linkId": { summary: "Cancel a pending request.", answer: message },
    "GET /api/therapist/patients/:patientId": { summary: "The patient and their sessions. Profile details only when the patient shares them.", answer: obj({ patient: obj({ id, name: text, email: text, patientCode: textOrNull, linkedSince: timeOrNull, sharesProfile: flag, profile: details.nullable(), exposurePreferences: details.nullable() }), sessions: list(therapistSession) }) },
    "DELETE /api/therapist/patients/:patientId": { summary: "End the relationship. Ends a running session, whose headset goes to its calm state, and cancels planned ones. `headsetSilent`: the headset didn't answer, so somebody in the room must take it off.", answer: obj({ message: text, sessionEnded: flag, headsetSilent: flag }) },
    "GET /api/patient/therapists": { summary: "Requests waiting for an answer, and therapists with access.", answer: obj({ therapists: list(obj({ linkId: id, status: linkStatus, requestedAt: time, respondedAt: timeOrNull, therapist: obj({ id, name: text, professionalTitle: textOrNull, specialization: textOrNull, clinicAddress: textOrNull, verified: flag }) })) }) },
    "POST /api/patient/requests/:linkId/respond": { summary: "Accept or decline a request.", body: links.postRequestsRespondBody, answer: obj({ message: text, status: linkStatus }) },
    "DELETE /api/patient/therapists/:linkId": { summary: "Take a therapist's access away. Cancels planned sessions and ends a running one.", answer: message },
  }),
  ...inGroup("Scenes", {
    "GET /api/scenes": { summary: "The active scenes with their settings.", answer: obj({ scenes: list(scene) }) },
    "GET /api/scenes/:slug": { summary: "One scene.", answer: obj({ scene }) },
  }),
  ...inGroup("Sessions", {
    "GET /api/dashboard": { summary: "The overview of the signed-in therapist or patient. `?dayStart=` gives the start of their day.", answer: dashboard, errors: { FORBIDDEN: "403" } },
    "GET /api/sessions": { summary: "Own sessions. `?scope=upcoming|past|cancelled|all`, `&patientId=`, `&limit=`. Patients never get notes, goals or headset details.", answer: obj({ sessions: list(session) }) },
    "GET /api/sessions/:id": { summary: "One session, as the caller may see it.", answer: oneSession },
    "POST /api/sessions": { summary: "Plan a session with a patient who gives access. Neither of the two can have another open session at that time. `suggestionsShown` records the choice next to the suggestions.", body: sessions.createSchema, status: 201, answer: ownSession, errors: { ...SCENE, LICENSE_EXPIRED: "403", PATIENT_NOT_LINKED: "403", NOT_FOUND: "404", NOT_APPROVED: "409", ALREADY_APPLIED: "409", TIME_TAKEN: "409" } },
    "PATCH /api/sessions/:id": { summary: "The plan before the start, the checklist and first rating before the end, results after the start.", body: sessions.updateSchema, answer: ownSession, errors: { ...SCENE, ...STATUS, VR_ALREADY_CONNECTED: "409", CONSENT_IN_USE: "409", TIME_TAKEN: "409" } },
    "POST /api/sessions/:id/start": { summary: "Needs a scene and the safety checklist. A level that isn't open yet answers `STAGE_GATE_BLOCKED` with the missing criteria; send it again with a reason of 10 or more characters, which is logged.", body: sessions.postSessionsStartBody, answer: ownSession, errors: { ...SCENE, ...STATUS, LICENSE_EXPIRED: "403", CHECKLIST_INCOMPLETE: "400", STAGE_GATE_BLOCKED: "409" } },
    "POST /api/sessions/:id/complete": { summary: "Ends the session and the headset's key, and prepares results, report draft and recommendation.", body: sessions.completeSchema, answer: ownSession, errors: STATUS },
    "POST /api/sessions/:id/cancel": { summary: "Cancel a planned session. The other side is notified.", body: sessions.postSessionsCancelBody, answer: oneSession, errors: STATUS },
    "POST /api/sessions/:id/feedback": { summary: "How the pace was, after a completed session.", body: sessions.postSessionsFeedbackBody, answer: obj({ session: patientSession }), errors: STATUS },
    "GET /api/sessions/:id/events": { summary: "The latest activity of the session.", answer: obj({ events: list(event), purgedAt: timeOrNull }) },
    "GET /api/sessions/:id/replay": { summary: "Every event of a completed session in the order in which it happened, with the seconds since the start.", answer: obj({ startedAt: timeOrNull, endedAt: timeOrNull, purgedAt: timeOrNull, events: list(obj({ id, source: text, type: text, payload: z.unknown(), at: time, seconds: num })) }), errors: STATUS },
    "GET /api/sessions/:id/stream": { summary: "Live updates (Server-Sent Events): `vr.status`, `session.event`, `command.updated`, `session.updated`, `therapist.status`, and a `ping` the page answers with `/presence`.", answer: text, type: "text/event-stream" },
  }),
  ...inGroup("Stopping at once", {
    "POST /api/sessions/:id/kill": { summary: "The emergency stop: ends the session, expires open changes and tells the headset to go to its calm state. Never waits for the headset. Pressing it twice is not an error. An administrator, or a therapist whose access has ended, gets the outcome without the session.", body: sessions.postSessionsKillBody, answer: stopped },
    "POST /api/sessions/:id/withdraw-consent": { summary: "The same when the patient withdraws their consent, by the patient or recorded by the therapist. Later headset data is refused.", body: sessions.postSessionsWithdrawConsentBody, answer: stopped },
    "POST /api/sessions/:id/vr/revoke": { summary: "A headset is lost or stolen: its key stops working at once. The session goes on, and another headset can be paired.", body: sessions.postSessionsVrRevokeBody, answer: done, errors: { VR_NOT_CONNECTED: "409" } },
    "POST /api/sessions/:id/presence": { summary: "The therapist's page is still there. After 30 seconds without it, harder changes wait and the patient is told.", body: sessions.postSessionsPresenceBody, answer: done },
  }),
  ...inGroup("Headset from the website", {
    "POST /api/sessions/:id/vr/pairing": { summary: "A 6-character code that works once, for 10 minutes.", body: sessions.postSessionsVrPairingBody, status: 201, answer: obj({ pairingCode: text, expiresAt: time, session: therapistSession }), errors: { ...SCENE, ...STATUS, VR_ALREADY_CONNECTED: "409", STAGE_GATE_BLOCKED: "409" } },
    "DELETE /api/sessions/:id/vr": { summary: "Disconnect the headset or cancel the code. The scene stays as it is.", answer: ownSession },
    "GET /api/sessions/:id/commands": { summary: "The changes sent in this session and what became of them.", answer: obj({ commands: list(command) }) },
    "POST /api/sessions/:id/commands": { summary: "Send a change to the headset. With `idempotencyKey` (one per click), a repeated request answers with the first command (200) and sends nothing.", body: sessions.postSessionsCommandsBody, status: 201, answer: oneCommand, errors: { ...SCENE, ...STATUS, VR_NOT_CONNECTED: "409", STAGE_GATE_BLOCKED: "409", IDEMPOTENCY_KEY_REUSED: "409", PROPOSAL_OUTDATED: "409" } },
    "POST /api/sessions/:id/commands/:commandId/:decision": { summary: "`approve`, `modify` (with `changes`) or `reject` a proposal of the assistant.", body: sessions.postSessionsCommandsDecisionBody, answer: oneCommand, errors: { ...SCENE, ...STATUS, VR_NOT_CONNECTED: "409", STAGE_GATE_BLOCKED: "409", PROPOSAL_OUTDATED: "409" } },
    "GET /api/assistant/status": { summary: "Whether the assistant is switched on and has a provider. Never in production.", answer: obj({ configured: flag, provider: textOrNull }) },
    "GET /api/sessions/:id/eirene": { summary: "What Eirene suggests now, from fixed rules. She sends nothing. Development only; elsewhere `AI_NOT_CONFIGURED`.", answer: obj({ advice: details }), errors: { ...STATUS, VR_NOT_CONNECTED: "409", NO_SCENE: "400", AI_NOT_CONFIGURED: "503" } },
    "POST /api/sessions/:id/eirene": { summary: "Tell Eirene how the patient is doing. A model reads the message, the rules choose the suggestions. `understood` is false when the model gave no answer.", body: sessions.postSessionsEireneBody, answer: obj({ advice: details, understood: flag }), errors: { ...STATUS, VR_NOT_CONNECTED: "409", NO_SCENE: "400", PERSONAL_DATA: "400", AI_NOT_CONFIGURED: "503" } },
    "POST /api/sessions/:id/assistant": { summary: "Ask the assistant for a proposal (201), a question back or a refusal (200). Development only; elsewhere `AI_NOT_CONFIGURED`.", body: sessions.postSessionsAssistantBody, status: 201, answer: obj({ result: details, command: command.optional() }), errors: { ...STATUS, VR_NOT_CONNECTED: "409", NO_SCENE: "400", PERSONAL_DATA: "400", PROPOSAL_OUTDATED: "409", AI_NOT_CONFIGURED: "503", AI_UNAVAILABLE: "503" } },
  }),
  ...inGroup("Progress, levels and recommendations", {
    "GET /api/therapist/patients/:patientId/progress": { summary: "Sessions, ratings, levels, stop requests, weeks, homework and recommendations of one patient.", answer: details },
    "GET /api/therapist/patients/:patientId/gate": { summary: "Whether a level is open, and which criteria are met.", query: clinical.getPatientsGateQuery, answer: obj({ gate: details }), errors: { VALIDATION_ERROR: "400" } },
    "PUT /api/therapist/patients/:patientId/gate-rule": { summary: "The criteria for this patient. The change and its reason are logged.", body: clinical.ruleSchema, answer: obj({ rule: gateRule }) },
    "GET /api/therapist/patients/:patientId/decisions": { summary: "The therapist's own decisions about this patient, with reasons.", answer: obj({ decisions: list(obj({ id, action: text, reason: textOrNull, metadata: z.unknown(), createdAt: time })) }) },
    "GET /api/therapist/patients/:patientId/fear-profile": { summary: "The fear profile, or null.", answer: obj({ profile: details.nullable() }) },
    "PUT /api/therapist/patients/:patientId/fear-profile": { summary: "Save it: 0 to 100 per fear, triggers, motion sickness and goal.", body: clinical.fearProfileSchema, answer: obj({ profile: details.nullable() }) },
    "GET /api/therapist/patients/:patientId/scene-suggestions": { summary: "Scenes that fit the patient, with reasons, and the ones held back.", answer: suggestions },
    "POST /api/therapist/patients/:patientId/scene-suggestions/reject": { summary: "Hide a suggestion until the next completed session or a change of the fear profile.", body: clinical.postPatientsSceneSuggestionsRejectBody, answer: suggestions, errors: { NOT_SUGGESTED: "409" } },
    "GET /api/therapist/approvals": { summary: "Everything that waits for the therapist's decision.", answer: obj({ recommendations: list(recommendation), recent: list(recommendation), reports: list(obj({ id, sessionId: id, createdAt: time, editedAt: timeOrNull, endedAt: timeOrNull, scene: sceneName.nullable(), patient: person })), commands: list(obj({ id, sessionId: id, instruction: textOrNull, createdAt: time, patient: person })) }) },
    "POST /api/therapist/patients/:patientId/recommendations": { summary: "Calculate a new recommendation from the latest results.", body: clinical.postPatientsRecommendationsBody, status: 201, answer: obj({ recommendation }), errors: { NO_RESULTS: "409" } },
    "POST /api/therapist/recommendations/:id/decision": { summary: "Approve, change (`changes` needed) or reject it.", body: clinical.postRecommendationsDecisionBody, answer: obj({ recommendation }), errors: { ALREADY_DECIDED: "409", STAGE_GATE_BLOCKED: "409", INVALID_SCENE_CONFIG: "400" } },
    "POST /api/therapist/recommendations/:id/apply": { summary: "Put an approved plan into a session that is scheduled.", body: clinical.postRecommendationsApplyBody, answer: obj({ ok: z.literal(true), sessionId: id }), errors: { ...SCENE, ...STATUS, VR_ALREADY_CONNECTED: "409", NOT_APPROVED: "409", ALREADY_APPLIED: "409" } },
  }),
  ...inGroup("Session reports", {
    "GET /api/sessions/:id/report": { summary: "The report, or null.", answer: obj({ report: report.nullable() }) },
    "POST /api/sessions/:id/report": { summary: "Write the draft (again) from the headset's data.", body: clinical.postSessionsReportBody, status: 201, answer: obj({ report }), errors: { ...STATUS, NO_RESULTS: "409", REPORT_APPROVED: "409" } },
    "PATCH /api/sessions/:id/report": { summary: "Edit the draft.", body: clinical.patchSessionsReportBody, answer: obj({ report }), errors: { REPORT_APPROVED: "409" } },
    "POST /api/sessions/:id/report/approve": { summary: "Approve exactly the text that is sent.", body: clinical.postSessionsReportApproveBody, answer: obj({ report }), errors: { REPORT_APPROVED: "409" } },
  }),
  ...inGroup("Safety review and help", {
    "GET /api/therapist/safety-flags": { summary: "Sessions to look at before the next one: very high distress, a stop or a lost connection. All patients, or `?patientId=`.", query: safety.getSafetyFlagsQuery, answer: obj({ flags: list(obj({ id, sessionId: id, reasons: list(reason), endedAt: timeOrNull, scene: sceneName.nullable(), patient: person, acknowledgedAt: timeOrNull, acknowledgedNote: textOrNull, createdAt: time })) }), errors: { NOT_FOUND: "404", VALIDATION_ERROR: "400" } },
    "POST /api/therapist/safety-flags/:id/acknowledge": { summary: "The therapist looked at it. The note is optional and stays private.", body: safety.postSafetyFlagsAcknowledgeBody, answer: done },
    "GET /api/patient/crisis": { summary: "Whether to show where to get help now. Never says a number or a verdict.", answer: obj({ notice: obj({ id, createdAt: time }).nullable() }) },
    "POST /api/patient/crisis/:id/dismiss": { summary: "The patient closes the help card.", body: safety.postPatientCrisisDismissBody, answer: done },
  }),
  ...inGroup("Homework", {
    "POST /api/therapist/patients/:patientId/homework": { summary: "Give a task: real world, breathing or grounding.", body: homework.postPatientsHomeworkBody, status: 201, answer: oneTask, errors: { LICENSE_EXPIRED: "403" } },
    "PATCH /api/therapist/homework/:id": { summary: "Change it before the patient starts.", body: homework.patchHomeworkBody, answer: oneTask, errors: STATUS },
    "POST /api/therapist/homework/:id/cancel": { summary: "Take an open task back.", answer: done, errors: STATUS },
    "GET /api/patient/homework": { summary: "Own tasks.", answer: obj({ tasks: list(task) }) },
    "GET /api/patient/homework/:id": { summary: "One own task.", answer: oneTask },
    "POST /api/patient/homework/:id/start": { summary: "Start it with a rating from 0 to 100.", body: homework.postHomeworkStartBody, answer: oneTask, errors: STATUS },
    "POST /api/patient/homework/:id/complete": { summary: "Finish it with a rating from 0 to 100.", body: homework.postHomeworkCompleteBody, answer: oneTask, errors: STATUS },
  }),
  ...inGroup("Notifications and contact", {
    "GET /api/notifications": { summary: "Own notifications and the number that is unread.", answer: obj({ unread: num, notifications: list(obj({ id, type: text, title: text, body: text, params: z.unknown(), link: textOrNull, readAt: timeOrNull, createdAt: time })) }) },
    "POST /api/notifications/read-all": { summary: "Mark all as read.", answer: message },
    "POST /api/notifications/:id/read": { summary: "Mark one as read.", answer: message },
    "POST /api/contact": { summary: "A message to the team.", body: contact.postBody, status: 201, answer: message },
  }),
  ...inGroup("The patient's own data", {
    "POST /api/patient/data/export": { summary: "A copy of the patient's data as JSON. Needs the password. What the therapist wrote is named in it but not included.", body: dataRequests.postPatientDataExportBody, answer: details, errors: { WRONG_PASSWORD: "400" } },
    "GET /api/patient/data/requests": { summary: "Own requests and their answers.", answer: obj({ requests: list(dataRequest) }) },
    "POST /api/patient/data/requests": { summary: "Ask for a copy of what the export leaves out, a correction, the deletion of everything, or a restriction. One open request of each kind. The answer is due after 6 working days.", body: dataRequests.postPatientDataRequestsBody, status: 201, answer: obj({ request: dataRequest }), errors: { ALREADY_REQUESTED: "409" } },
    "POST /api/patient/data/requests/:id/cancel": { summary: "Take an open request back.", answer: done },
  }),
  ...inGroup("Administration", {
    "GET /api/admin/therapists": { summary: "Therapists by `?status=PENDING_REVIEW|APPROVED|REJECTED|INCOMPLETE`.", answer: obj({ therapists: list(obj({ userId: id, name: text, email: text, accountStatus: text, professionalTitle: textOrNull, specialization: textOrNull, verificationStatus: verification, submittedAt: timeOrNull, licenseExpiresAt: textOrNull, licenseCheckedAt: timeOrNull })) }) },
    "GET /api/admin/therapists/:userId": { summary: "The profile, documents and earlier reviews of a therapist.", answer: obj({ therapist: details }) },
    "POST /api/admin/therapists/:userId/review": { summary: "Approve or send back; sending back needs a reason. Approving needs a license document and `licenseExpiresAt`: its last day, or null when it shows none.", body: admin.postTherapistsReviewBody, answer: message, errors: { ...STATUS, LICENSE_MISSING: "409" } },
    "POST /api/admin/therapists/:userId/license": { summary: "Enter until when the license of an approved therapist is valid, after a renewal. The day after it, they can't take on patients or plan and start sessions.", body: admin.postTherapistsLicenseBody, answer: done, errors: { ...STATUS, LICENSE_MISSING: "409" } },
    "POST /api/admin/therapists/:userId/suspend": { summary: "Signs a therapist out everywhere, ends their running sessions, cancels the planned ones and tells the patients. Needs the own password and a reason.", body: admin.postTherapistsSuspendBody, answer: obj({ endedSessions: num, cancelledSessions: num, headsetSilent: flag }), errors: { ...STATUS, WRONG_PASSWORD: "400" } },
    "POST /api/admin/therapists/:userId/reinstate": { summary: "Lifts a suspension. Cancelled sessions stay cancelled.", body: admin.postTherapistsReinstateBody, answer: done, errors: { ...STATUS, WRONG_PASSWORD: "400" } },
    "GET /api/admin/data-requests": { summary: "The register of patients' requests about their data: `?status=OPEN|CLOSED`. Patients appear by their code.", query: admin.getDataRequestsQuery, answer: obj({ requests: list(obj({ ...dataRequest.shape, patientCode: text, enteredByAdmin: flag, overdue: flag, accountDeleted: flag })) }), errors: { VALIDATION_ERROR: "400" } },
    "POST /api/admin/data-requests": { summary: "Enter a request that came by email, by phone or in person.", body: admin.postDataRequestsBody, status: 201, answer: obj({ id, dueAt: time }), errors: { NOT_FOUND: "404", ALREADY_REQUESTED: "409" } },
    "POST /api/admin/data-requests/:id/decision": { summary: "Close a request with an answer for the patient. Needs the own password. Completing a deletion deletes the patient and all their records for good; not within 15 minutes of a session.", body: admin.postDataRequestsDecisionBody, answer: done, errors: { ...STATUS, WRONG_PASSWORD: "400", SESSION_RUNNING: "409" } },
    "GET /api/admin/live-sessions": { summary: "Sessions running now, for the emergency stop and lost headsets. No clinical content.", answer: obj({ sessions: list(obj({ id, status: sessionStatus, startedAt: timeOrNull, therapistName: text, patientCode: textOrNull, vrStatus, hadHeadset: flag, deviceName: textOrNull, therapistConnected: flag })) }) },
    "POST /api/admin/two-factor/reset": { summary: "For a therapist or administrator who lost the phone and the recovery codes: turns two-step sign-in off and signs them out everywhere. Needs the own password and a reason; the owner is told.", body: admin.postTwoFactorResetBody, answer: done, errors: { WRONG_PASSWORD: "400", NOT_FOUND: "404", OWN_ACCOUNT: "409", NOT_ON: "409" } },
    "GET /api/admin/flags": { summary: "The feature switches.", answer: flags },
    "PUT /api/admin/flags/:key": { summary: "Switch a scene or feature on or off, with a reason. What isn't built can't be switched on.", body: admin.putFlagsBody, answer: flags, errors: { FEATURE_NOT_READY: "409" } },
    "GET /api/admin/contact-messages": { summary: "Messages from the contact form.", answer: obj({ messages: list(details) }) },
    "GET /api/admin/audit": { summary: "The audit trail, 50 entries per page, without reasons or clinical details.", query: admin.getAuditQuery, answer: obj({ entries: list(obj({ id, actorId: textOrNull, actorRole: text, action: text, entityType: text, entityId: textOrNull, ip: textOrNull, createdAt: time, actorName: textOrNull, patientCode: textOrNull, hasReason: flag })), nextBefore: timeOrNull }), errors: { VALIDATION_ERROR: "400" } },
    "GET /api/admin/retention": { summary: "How long data is kept, and the last clean-ups.", answer: obj({ policy: details, runs: list(details) }) },
    "POST /api/admin/retention/run": { summary: "Clean up now.", answer: details, errors: { RETENTION_RUNNING: "409" } },
  }),
  ...inGroup("Headset", {
    "POST /api/vr/connect": { summary: "Pair with the code from the website. Answers the key for this session.", body: vr.postConnectBody, answer: obj({ token: text, tokenType: z.literal("Bearer"), expiresInSeconds: num, heartbeatIntervalSeconds: num, session: vrSession }), errors: { INVALID_PAIRING_CODE: "401" } },
    "GET /api/vr/session": { summary: "The plan of the session.", answer: obj({ session: vrSession }) },
    "POST /api/vr/heartbeat": { summary: "Every 10 seconds. A 401 with `forceSafeState: true` means: go to the calm state now.", body: vr.postHeartbeatBody, answer: obj({ ok: z.literal(true), sessionStatus, pendingCommands: num, therapistConnected: flag }) },
    "POST /api/vr/telemetry": { summary: "Up to 50 events. `eventId` stores an event once; `sentAt` corrects a wrong headset clock. Accepted for 15 minutes after the end, except after withdrawn consent or a revoked key.", body: vr.postTelemetryBody, status: 202, answer: obj({ accepted: num, duplicates: num }) },
    "GET /api/vr/commands": { summary: "Approved changes that wait, every 2 seconds.", answer: obj({ commands: list(obj({ id, changes: list(obj({ parameter: text, value: z.unknown() })), ageSeconds: num })) }) },
    "POST /api/vr/commands/:commandId/result": { summary: "Whether the change was made, and the settings the scene now runs with.", body: vr.postCommandsResultBody, answer: done, errors: STATUS },
    "POST /api/vr/disconnect": { summary: "The headset leaves the session.", answer: done },
  }),
};
