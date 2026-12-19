# MindWell API reference

Base path: `/api`. JSON in and out. Errors look like `{ "message": "...", "code": "MACHINE_CODE", "errors"?: [{ "path", "message" }] }`.

**Web authentication** uses an httpOnly, SameSite=Lax cookie (`mw_session`) set by `POST /api/auth/login`. The token is never returned in a response body and never stored in browser storage. The **Unity VR application** uses separate, session-scoped Bearer tokens (see `VR_INTEGRATION.md`).

Roles: `PATIENT`, `THERAPIST`, `ADMIN`. "Verified therapist" means an administrator approved the therapist's profile.

## Authentication — `/api/auth`
| Method | Path | Who | Purpose |
|---|---|---|---|
| POST | `/register` | public | Create a patient or therapist account. Optional `profile` holds the sign-up answers (gender, dateOfBirth, supportPreferences, shareDataWithTherapist, hasVrHeadset, clinicAddress, licenseNumber, acceptedTerms, acceptedPrivacy). Sends a verification link. |
| GET | `/verify-email?token=` | public | Activate the account. |
| POST | `/login` | public | Sets the session cookie. Rate limited (5 failed attempts / 15 min). |
| POST | `/logout` | any | Clears the cookie and invalidates all of the user's sessions. |
| GET | `/me` | signed in | Current user (401 when signed out). |
| GET | `/session` | public | Current user, or `{ "user": null }` when signed out. |
| POST | `/change-password` | signed in | `{ currentPassword, newPassword }`. Signs out other devices. |
| POST | `/forgot-password` | public | Sends a reset link (same answer whether or not the email exists). |
| POST | `/reset-password` | public | `{ token, newPassword }`. |

## Profiles
| Method | Path | Who | Purpose |
|---|---|---|---|
| GET | `/profile` | signed in | User + patient profile (incl. patient code) or therapist profile (incl. documents, verification status, latest review). |
| PATCH | `/profile` | signed in | Edit name, phone and role-specific fields. Email changes are not supported yet. |
| POST | `/therapist/documents` | therapist | `{ documentType, fileName, mimeType, data(base64) }`. PDF/PNG/JPG, ≤ 5 MB, content checked. Only while INCOMPLETE or REJECTED. |
| GET | `/therapist/documents/:id/file` | owner therapist, admin | Download a document. |
| DELETE | `/therapist/documents/:id` | therapist | Remove a document (while editable). |
| POST | `/therapist/verification/submit` | therapist | Submit for review; requires title, specialization, license number and a license or degree document. |

## Patient–therapist access
| Method | Path | Who | Purpose |
|---|---|---|---|
| GET | `/therapist/patients` | therapist | Pending and active patients (names only after acceptance). |
| POST | `/therapist/patients/requests` | verified therapist | `{ patientCode }` (9 digits). Notifies the patient. |
| GET | `/therapist/patients/requests/:linkId` | therapist | Status of a request (pending, accepted, declined…). |
| DELETE | `/therapist/patients/requests/:linkId` | therapist | Cancel a pending request. |
| GET | `/therapist/patients/:patientId` | therapist with active access | Patient details (profile fields only if the patient shares them) and session history. |
| DELETE | `/therapist/patients/:patientId` | therapist | End the relationship; cancels upcoming sessions. |
| GET | `/patient/therapists` | patient | Pending requests and therapists with access. |
| POST | `/patient/requests/:linkId/respond` | patient | `{ accept: boolean }`. |
| DELETE | `/patient/therapists/:linkId` | patient | Remove a therapist's access; cancels upcoming sessions. |

## Scenes (public)
| Method | Path | Purpose |
|---|---|---|
| GET | `/scenes` | Active scenes with parameter definitions. |
| GET | `/scenes/:slug` | One scene. |

## Sessions
| Method | Path | Who | Purpose |
|---|---|---|---|
| GET | `/dashboard` | therapist, patient | Role-specific overview (stats, today, upcoming, progress). |
| GET | `/sessions?scope=upcoming\|past\|cancelled\|all&patientId=` | therapist, patient | List. Patients never receive notes, goals or VR details. |
| GET | `/sessions/:id` | owner therapist or patient | One session (role-aware). |
| POST | `/sessions` | verified therapist | `{ patientId, scheduledAt, plannedMinutes?, goal?, sceneId?, sceneConfig? }`. Requires active access. |
| PATCH | `/sessions/:id` | verified therapist | Plan and scene settings (before start), checklist and baseline anxiety (before end), results (after start). |
| POST | `/sessions/:id/start` | verified therapist | Requires a scene and the safety checklist. |
| POST | `/sessions/:id/complete` | verified therapist | `{ anxietyPeak?, anxietyAfter?, notes?, nextStep?, summaryShared?, realWaterTest? }`. Revokes the VR link. `realWaterTest` (≤ 2000 chars, therapist-only) records an optional real-water behavioural test. |
| POST | `/sessions/:id/cancel` | therapist or patient | Scheduled sessions only. Notifies the other side. |
| GET | `/sessions/:id/events` | therapist | Session activity (therapist, VR client and system events). |
| GET | `/sessions/:id/stream` | therapist | Server-Sent Events: `vr.status`, `session.event`, `command.updated`, `session.updated`. |
| POST | `/sessions/:id/vr/pairing` | verified therapist | Create a single-use 6-character pairing code (10 min). |
| DELETE | `/sessions/:id/vr` | verified therapist | Disconnect / cancel pairing; revokes VR tokens. |
| GET | `/sessions/:id/commands` | therapist | Scene change commands and their status. |
| POST | `/sessions/:id/commands` | verified therapist | `{ changes: { parameter: value } }` → APPROVED command for the connected VR app. 409 `VR_NOT_CONNECTED` otherwise. |
| POST | `/sessions/:id/commands/:commandId/approve\|reject` | verified therapist | Decide on an AI proposal. |
| GET | `/assistant/status` | therapist | `{ configured, provider }`. |
| POST | `/sessions/:id/assistant` | verified therapist | `{ instruction }`. 503 `AI_NOT_CONFIGURED` until a provider is connected. |

## Notifications — `/api/notifications`
`GET /` (list + unread count), `POST /:id/read`, `POST /read-all`.

## Contact — `/api/contact`
`POST /` `{ name, email, topic?, message }`. Stored for the team; rate limited.

## Administration — `/api/admin` (admin only)
`GET /therapists?status=PENDING_REVIEW|APPROVED|REJECTED|INCOMPLETE`, `GET /therapists/:userId`, `POST /therapists/:userId/review` `{ decision: "APPROVED"|"REJECTED", reason? }` (reason required for REJECTED), `GET /contact-messages`.

## VR client — `/api/vr`
See `VR_INTEGRATION.md`: `POST /connect`, `GET /session`, `POST /heartbeat`, `POST /telemetry`, `GET /commands`, `POST /commands/:id/result`, `POST /disconnect`.
