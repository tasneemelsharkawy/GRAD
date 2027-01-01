# Threat model

What could go wrong on purpose or by accident, what MindScene does about it, and what remains. It covers the code in this
repository, not the clinic's network, computers or staff.

**What must be protected, in this order:** the safety of the person in the headset, the patient's records, and the trace
of who did what.

## The headset's key: transport and storage
The headset gets its key with a pairing code that works once, for 10 minutes. The server keeps only a hash of the code.
The key opens one session and nothing else, for at most four hours. It travels in a header, never in an address, so it
doesn't end up in logs. `REQUIRE_HTTPS=true` refuses unencrypted requests. On the headset the key lies in the app's
private storage, next to ratings that couldn't be sent yet, for at most five hours. **What remains:** somebody with
developer access to an unlocked headset can read that storage; they get one session, not the patient's name or record.
Without HTTPS anybody on the same Wi-Fi can read the key, so production must switch `REQUIRE_HTTPS` on.

## A lost or stolen headset
The therapist or an administrator blocks the headset (`POST /api/sessions/:id/vr/revoke`). Its key fails from the next
request on, changes that were waiting are thrown away, and the block is in the audit log with its reason. The answer also
sends the headset to its calm state. **What remains:** a headset that is offline doesn't hear about it, but it can't send or
fetch anything either. Somebody has to notice the loss; until then the key works, for at most four hours.

## Replay: something old arrives again
Each change carries a key that is used once, so a double click or a repeated request makes one change. A change that raises
the exposure is thrown away after 45 seconds and is never repeated by the server; darker, stormier and louder count as raising it. A proposal of the
assistant can be approved for 60 seconds, and not at all once the patient has stopped or paused. Every event from the headset has its own
id and is stored once. All time limits use the server's clock, so a wrong clock in the headset can't stretch them. **What
remains:** changes that make a scene easier have no time limit, on purpose: a late easing is harmless, a lost one is not.
Somebody who steals a valid key can still send new events in that session until it ends or is blocked.

## Consent withdrawn in the middle of a session
The patient (on their own page) or the therapist withdraws the consent. In one step the session ends, the headset's key
stops working and waiting changes expire. Unlike after a normal end, late data from the headset is refused. When the
access ends in the middle of a session, whether the patient or the therapist ends it or an administrator suspends the therapist, the
same happens, so no scene runs on with nobody who can stop it. **What remains:** what was recorded before stays in the clinical
record until the patient asks for its deletion and an administrator carries it out. An offline headset still shows the
scene until it is online or taken off, so the page tells the therapist to act in the room.

## What an administrator can reach
Administrators check therapists, read who did what, stop a session and block a headset. They never see notes, ratings,
reasons or patient names; patients appear by their code. They can suspend a therapist and, after a patient's request, delete that
patient for good. Both need their own password again and are in the audit log. **What remains:** one administrator can delete a
patient alone, without a second person; only a backup brings the data back. This is checked on the server for every route. Therapists and
administrators sign in with a second step, and in production they can't skip it. Audit entries can't be changed, not even
by the program: the database refuses it. **What remains:** whoever runs the database can read everything in it and could
remove that protection. An administrator can also stop a session without need; it is logged, and the therapist is told.

## Too many requests: guessing, spam and floods
Nobody works as fast as a program, so there are limits. A refused request gets `429 RATE_LIMITED`.

| What | Limit | Counted for |
|---|---|---|
| **Stopping, easing or completing a session, withdrawing consent, blocking a headset, "the therapist is here"** | **none, on purpose** | |
| Everything else under `/api` | 1200 a minute | one address |
| Everything a signed-in person does | 600 a minute, of which 120 changes | one account |
| Requests of a headset that are refused (wrong key) | 300 a minute | one address |
| Pairing codes | 10 a minute | one address |
| Failed sign-ins | 5 in 15 minutes | one account at one address |
| Failed sign-ins, all accounts together | 50 in 15 minutes | one address |
| Wrong current password when changing it | 5 in 15 minutes | one account |
| Wrong second-step codes | 5 in 15 minutes | one account |
| New accounts | 20 an hour | one address |
| "Forgot password" / "send the link again" | 3 / 5 in 15 minutes | one address |
| The same two together, so nobody can flood somebody's inbox | 5 an hour | one mailbox |
| Setting the new password | 5 in 15 minutes | one address |
| "Is this email free?" | 20 in 15 minutes | one address |
| Contact form | 5 in 15 minutes | one address |
| Uploads | 30 an hour, 5 MB each | one account |

An emergency stop that answers "too many requests" would be worse than any flood. That is why the first row exists, and a
test floods the server and then presses the button (`tests/limits.test.ts`). The numbers are the developers' choice: far above what
a person needs, not measured with a real clinic. A big clinic behind one address can raise them (`RATE_LIMIT_…` in
`.env.example`). **What remains:** the counters are in memory, so they start again after a restart and count for each API instance
on its own. Somebody with many addresses can guess the password of one account slowly; therapists and administrators have the
second step against that, patients don't. A flood from thousands of computers must be stopped before it reaches the program,
by the hosting company or a service in front of it.

## Stealing the uploaded documents
National IDs and licences are what a thief can use at once. They are encrypted on the disk with a key of their own, never served
from a folder, and open only for their owner and administrators
([DATA_PROTECTION.md](DATA_PROTECTION.md#uploaded-documents)). **What remains:** a thief who controls the running server also reaches
the key, and an administrator can open every document; the audit trail shows it.

## Somebody takes a patient's whole record
A patient can download their data as one file, so somebody at their open computer could too. The download needs the password again,
wrong ones are counted (five in 15 minutes), and each download is in the audit log. **What remains:** after that the file is only as
safe as the computer it is on; the page warns about shared computers.

## A therapist without a valid licence
Approval needs a licence document and the last day it shows; a degree is not enough. After that day the server refuses new work with
patients. **What remains:** a forged licence, or one that the authority withdraws in between: MindScene can't ask the authority, so an
administrator has to hear about it and suspend the account. People can also lie about their age when they sign up.

## A password or key in Git
Whatever is pushed to GitHub is known from then on, also after it is deleted. `npm run check:secrets` runs on every pull request and
stops at private keys, tokens, addresses with a password and `.env` files. **What remains:** it looks at the current files, not at
older commits, and can't recognise every secret. A pull request is checked after the push, so a secret it finds must still be changed.
`Backend/.env` was in Git until December 2026. It is out of the current files, and the server refuses to start with the `JWT_SECRET` that stood in it.
Older commits, copies and forks can still hold the file, so the database password in it must be changed too, wherever it is used.

## Input nobody thought of
`tests/fuzz.test.ts` sends thousands of made-up requests to every route and made-up measurements to the clinical rules
([TESTING.md](TESTING.md#fuzz-tests)). **What remains:** it finds crashes and wrong access, not every wrong answer.

## Losing the records
A broken disk, a wrong command or a virus that encrypts everything. `npm run backup` saves the database and the documents
encrypted and proves each time that they can be restored ([BACKUPS.md](BACKUPS.md)). **What remains:** somebody has to set up the daily
run, the second place and the alarm. Up to a day of work can be lost. A thief who controls the server can also
delete the backups it can reach, so one copy must be out of its reach.

## Somebody pretends to have lost their phone
Resetting two-step sign-in is the way around it, so it is the obvious thing to trick an administrator into. It needs another
administrator, their own password again and a written reason; the person is told in MindScene and by email, and the audit log keeps it.
**What remains:** an administrator who doesn't call back on a known number. The steps are in
[DATA_PROTECTION.md](DATA_PROTECTION.md#signing-in-with-a-second-step).

## Data for an AI
In production no AI is connected: the code refuses to switch `ai.assistant` on. In development it can use a model on the
same computer (Ollama); other addresses and cloud models are refused, so nothing leaves the computer. The model gets the
therapist's instruction, the scene's settings and their allowed ranges, and never private notes, names or codes
([AI.md](AI.md)). A suggestion changes nothing until the therapist approves it, and it can raise a setting only by a small step. Instructions with the patient's name, an
email address or a long number are refused. **What remains:** the filter can't recognise a nickname, a misspelt name or a name
written in another alphabet than in the account; the page asks therapists to leave names out. Instructions that led to a proposal are stored with
the session.

## Not covered here
A stolen, unlocked laptop with an open session; attacks on the clinic's network; a flood from many computers at once; faults in Unity, the headset's system or the libraries. They need the clinic's own measures.
