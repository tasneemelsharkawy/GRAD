import { Suspense, lazy, useCallback, useEffect, useRef, useState } from "react";
import type { FormEvent, RefObject } from "react";
import type { EireneWish } from "../three/EireneStage";
import picture from "../assets/eirene.webp";
import { ApiError, api, errorMessage, useApi } from "../lib/api";
import type { ParameterDefinition, SceneConfig } from "../lib/api";
import { fromTo, tr, trText } from "../lib/i18n";
import type { ApiText } from "../lib/i18n";
import { ConfirmDialog, Notice } from "./AppShell";
import { OverrideCancelled, useStageGate } from "./Clinical";
import { formatValue } from "./Scenes";

/*
 * Eirene suggests, next to the assistant that carries out instructions. Her suggestions come from the server's rules
 * (Backend/src/services/eirene.ts). Accepting one always takes a second click in a window that says what will change.
 */

type Suggestion = { id: string; title: ApiText; changes: { parameter: string; value: number | boolean; previous: number | boolean; harder: boolean }[] };
type Advice = { state: "DANGER" | "PAUSED" | "EASE" | "STAY" | "ASK" | "NEXT" | "REFUSED"; message: ApiText; suggestions: Suggestion[] };
const QUICK_MESSAGES = [["comfortable", "The patient is calm"], ["coping", "The patient is nervous but manages"], ["struggling", "The patient is struggling"]] as const;
/** After a message about the patient, ratings alone don't bring back a harder suggestion for this long. */
const MESSAGE_COUNTS_MS = 120_000;

/** Her 3D part is loaded only when a session is live. */
const EireneStage = lazy(() => import("../three/EireneStage"));
let ruler: CanvasRenderingContext2D | null | undefined;
/** Where the last written letter is on the screen, in both writing directions. */
function penAt(input: HTMLInputElement, text: string) {
  ruler ??= document.createElement("canvas").getContext("2d");
  if (!ruler) return null;
  const style = getComputedStyle(input), box = input.getBoundingClientRect();
  ruler.font = `${style.fontSize} ${style.fontFamily}`;
  const written = Math.min(ruler.measureText(text).width, box.width - 30);
  return { x: style.direction === "rtl" ? box.right - 14 - written : box.left + 14 + written, y: box.top + box.height / 2 };
}

/** Eirene above the writing box: she watches what is written, follows the mouse, and waves when she is clicked. Without 3D her picture is shown. */
function LivingEirene({ text, pose, joy, input, onPoke }: { text: string; pose: EireneWish["pose"]; joy: number; input: RefObject<HTMLInputElement | null>; onPoke: () => void }) {
  const wish = useRef<EireneWish>({ pose, watching: false, pen: null, plays: { wave: 0, joy } });
  const [flat, setFlat] = useState(false);
  const fail = useCallback(() => setFlat(true), []);
  useEffect(() => { Object.assign(wish.current, { pose, watching: Boolean(text), pen: text && input.current ? penAt(input.current, text) : null }); wish.current.plays.joy = joy; }, [text, pose, joy, input]);
  const still = <img className="ei-still" src={picture} alt="" width={130} height={130} />;
  return (
    <button type="button" className="ei-sky" aria-label={tr("Ask Eirene to look again")} onClick={() => { wish.current.plays.wave++; onPoke(); }}>
      {flat ? still : <Suspense fallback={null}><EireneStage wish={wish} onFail={fail} /></Suspense>}
    </button>
  );
}

export function EirenePanel({ sessionId, live, parameters, config, signal, onSent }: { sessionId: string; live: boolean; parameters: ParameterDefinition[]; config: SceneConfig; signal: string; onSent: () => Promise<unknown> }) {
  const status = useApi<{ configured: boolean }>("/assistant/status");
  const ready = (status.data?.configured ?? false) && live;
  const [advice, setAdvice] = useState<Advice | null>(null);
  const [said, setSaid] = useState<{ text: string; note?: string } | null>(null);
  const [text, setText] = useState(""); const [busy, setBusy] = useState(false); const [sending, setSending] = useState(false);
  const [asking, setAsking] = useState<Suggestion | null>(null); const [result, setResult] = useState<{ kind: "success" | "error"; text: string } | null>(null);
  const [declined, setDeclined] = useState<string[]>([]); const [accepted, setAccepted] = useState(0);
  const messageAt = useRef(0), latest = useRef(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const { guard, dialog } = useStageGate();

  const look = useCallback(async () => {
    const turn = ++latest.current;
    try {
      const { advice: next } = await api<{ advice: Advice }>(`/sessions/${sessionId}/eirene`);
      if (turn !== latest.current) return; // a newer answer is on its way
      if (Date.now() - messageAt.current < MESSAGE_COUNTS_MS && !["EASE", "PAUSED"].includes(next.state)) return;
      setAdvice(next); setSaid(null);
    } catch { /* the page shows a lost connection itself */ }
  }, [sessionId]);
  // Looks again when something happened in the session, and now and then because time at a stage counts too.
  useEffect(() => {
    if (!ready) return;
    const soon = window.setTimeout(look, 400), often = window.setInterval(look, 20_000);
    return () => { window.clearTimeout(soon); window.clearInterval(often); };
  }, [ready, signal, look]);

  async function tell(message: string, feeling?: string) {
    if (message.length < 2 || !ready || busy) return;
    setText(""); setBusy(true); setResult(null); setDeclined([]); setSaid({ text: message });
    const turn = ++latest.current;
    try {
      const r = await api<{ advice: Advice; understood: boolean }>(`/sessions/${sessionId}/eirene`, { body: feeling ? { feeling } : { message } });
      if (turn !== latest.current) latest.current++; // an automatic look started meanwhile: this answer wins
      if (r.understood) messageAt.current = Date.now();
      setAdvice(r.advice); setSaid({ text: message, ...(r.understood ? {} : { note: tr("I couldn't read your message just now. This comes from the ratings only.") }) });
    } catch (err) { setResult({ kind: "error", text: errorMessage(err) }); } finally { setBusy(false); }
  }
  async function accept(suggestion: Suggestion) {
    setSending(true); setResult(null);
    const pick = (field: "value" | "previous") => Object.fromEntries(suggestion.changes.map((c) => [c.parameter, c[field]]));
    try {
      await guard((overrideReason) => api(`/sessions/${sessionId}/commands`, { body: { changes: pick("value"), eirene: { previous: pick("previous") }, ...(overrideReason ? { overrideReason } : {}) } }));
      setDeclined((d) => [...d, suggestion.id]); setResult({ kind: "success", text: tr("Sent to the headset.") }); setAccepted((n) => n + 1); await onSent();
    } catch (err) {
      if (!(err instanceof OverrideCancelled)) setResult({ kind: "error", text: errorMessage(err) });
      if (err instanceof ApiError && err.code === "PROPOSAL_OUTDATED") { messageAt.current = 0; void look(); }
    } finally { setSending(false); setAsking(null); }
  }
  // When her advice changes, what was declined before may be offered again.
  const adviceKey = JSON.stringify(advice);
  useEffect(() => setDeclined([]), [adviceKey]);
  const open = (advice?.suggestions ?? []).filter((s) => !declined.includes(s.id) && s.changes.every((c) => config[c.parameter] === c.previous));
  const changeText = (c: Suggestion["changes"][number]) => { const def = parameters.find((p) => p.key === c.parameter); return def ? `${tr(def.label)}: ${fromTo(formatValue(def, c.previous), formatValue(def, c.value))}` : c.parameter; };

  return (
    <section className="th-panel th-panel--auto ei-panel" aria-labelledby="eirene-title">
      <div className="ei-head">{!ready && <img className="ei-picture" src={picture} alt="" width={64} height={64} />}<div><h2 id="eirene-title">{tr("Eirene")}</h2><p className="th-fineprint">{tr("Suggests. You decide.")}</p></div></div>
      {status.data && !status.data.configured && <p className="th-muted">{tr("Eirene isn't switched on yet.")}</p>}
      {status.data?.configured && !live && <p className="th-muted">{tr("Eirene helps during a session in progress, while the headset is connected.")}</p>}
      {ready && (
        <div className="th-chat" aria-live="polite">
          {said && <p className="th-chat-msg is-you"><span dir="auto">{said.text}</span></p>}
          {busy ? <p className="th-fineprint">{tr("Eirene is reading…")}</p> : advice && <p className={`th-chat-msg is-system${advice.state === "DANGER" ? " is-danger" : ""}`}>{said?.note && <>{said.note}{" "}</>}{trText(advice.message)}</p>}
          {!busy && open.map((s) => (
            <div key={s.id} className="ei-suggestion" role="group" aria-label={trText(s.title)}>
              <div><strong>{trText(s.title)}</strong>{s.changes.map((c) => <small key={c.parameter}>{changeText(c)}{c.harder && <>{" "}<b className="cl-raise">{tr("Raises exposure")}</b></>}</small>)}</div>
              <div className="ei-buttons">
                <button type="button" className="th-button th-button--primary th-button--small" disabled={sending} onClick={() => setAsking(s)}>{tr("Accept")}</button>
                <button type="button" className="th-text-button" onClick={() => setDeclined((d) => [...d, s.id])}>{tr("Not now")}</button>
              </div>
            </div>
          ))}
        </div>
      )}
      {result && <Notice kind={result.kind}>{result.text}</Notice>}
      {ready && <>
        <div className="th-chip-row">{QUICK_MESSAGES.map(([feeling, m]) => <button key={m} type="button" className="th-chip" disabled={busy} onClick={() => void tell(tr(m), feeling)}>{tr(m)}</button>)}</div>
        <LivingEirene text={text} input={inputRef} joy={accepted} pose={busy ? "reading" : advice?.state === "EASE" || advice?.state === "DANGER" ? "worried" : open.length ? "pointing" : "idle"} onPoke={() => void look()} />
        <form className="th-chat-form" onSubmit={(e: FormEvent) => { e.preventDefault(); void tell(text.trim()); }}>
          <label className="th-sr" htmlFor="eirene-input">{tr("Tell Eirene how the patient is doing")}</label>
          <input id="eirene-input" ref={inputRef} dir={text ? "auto" : undefined} value={text} maxLength={500} onChange={(e) => setText(e.target.value)} placeholder={tr("How is the patient doing?")} disabled={busy} />
          <button className="th-button th-button--primary th-button--small" disabled={busy || text.trim().length < 2}>{tr("Tell her")}</button>
        </form>
        <p className="th-fineprint">{tr("Don't write names. Eirene can be wrong: what you see of the patient comes first.")}</p>
      </>}
      {asking && (
        <ConfirmDialog title={tr("Accept this suggestion?")} confirmLabel={tr("Yes, send it")} cancelLabel={tr("No, go back")} danger={false} busy={sending} onCancel={() => setAsking(null)} onConfirm={() => void accept(asking)}>
          <strong>{trText(asking.title)}</strong>
          <ul className="cl-plain">{asking.changes.map((c) => <li key={c.parameter}>{changeText(c)}{c.harder && <>{" "}<strong className="cl-raise">{tr("Raises exposure")}</strong></>}</li>)}</ul>
          <span>{tr("This goes to the patient's headset now. Are you sure it is right for the patient at this moment?")}</span>
        </ConfirmDialog>
      )}
      {dialog}
    </section>
  );
}
