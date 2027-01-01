/*
 * Drives an installed Chrome or Edge through its DevTools connection, so the browser tests need no extra packages.
 * Set CHROME_PATH when the browser is somewhere else.
 */
import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

const PLACES = [process.env.CHROME_PATH, "C:/Program Files/Google/Chrome/Application/chrome.exe", "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe", "/usr/bin/google-chrome", "/usr/bin/chromium", "/usr/bin/chromium-browser", "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"];
const wait = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

export async function openBrowser() {
  const program = PLACES.find((p) => p && existsSync(p));
  if (!program) throw new Error("No Chrome or Edge found. Install one or set CHROME_PATH.");
  const profile = mkdtempSync(path.join(tmpdir(), "mindscene-browser-"));
  const child = spawn(program, ["--headless=new", "--remote-debugging-port=0", `--user-data-dir=${profile}`, "--no-first-run", "--no-default-browser-check", "--disable-extensions", "--lang=en-GB", ...(process.env.CI ? ["--no-sandbox"] : []), "about:blank"], { stdio: ["ignore", "ignore", "pipe"] });
  const address = await new Promise<string>((resolve, reject) => {
    let text = "";
    const timer = setTimeout(() => reject(new Error(`The browser didn't start: ${text}`)), 20_000);
    child.stderr.on("data", (d) => { text += d; const m = text.match(/ws:\/\/\S+/); if (m) { clearTimeout(timer); resolve(m[0]); } });
  });
  const socket = new WebSocket(address);
  await new Promise((resolve, reject) => { socket.onopen = resolve; socket.onerror = reject; });
  let next = 0;
  const waiting = new Map<number, { resolve: (v: any) => void; reject: (e: Error) => void }>();
  const listeners = new Set<(m: any) => void>();
  socket.onmessage = ({ data }) => {
    const m = JSON.parse(String(data));
    if (!m.id) return listeners.forEach((l) => l(m));
    const w = waiting.get(m.id); waiting.delete(m.id);
    if (m.error) w?.reject(new Error(m.error.message)); else w?.resolve(m.result);
  };
  const send = (method: string, params: object = {}, sessionId?: string) => new Promise<any>((resolve, reject) => { waiting.set(++next, { resolve, reject }); socket.send(JSON.stringify({ id: next, method, params, sessionId })); });

  /** A window of its own: no cookies or storage shared with the others, like another person's computer. */
  async function person(origin: string) {
    const { browserContextId } = await send("Target.createBrowserContext");
    const { targetId } = await send("Target.createTarget", { url: "about:blank", browserContextId, width: 1280, height: 1000 });
    const { sessionId } = await send("Target.attachToTarget", { targetId, flatten: true });
    const problems: string[] = []; const requests: { method: string; path: string }[] = [];
    listeners.add((m) => {
      if (m.sessionId !== sessionId) return;
      if (m.method === "Runtime.exceptionThrown") problems.push(m.params.exceptionDetails.exception?.description ?? m.params.exceptionDetails.text);
      if (m.method === "Log.entryAdded" && m.params.entry.source === "security") problems.push(m.params.entry.text);
      if (m.method === "Network.requestWillBeSent") requests.push({ method: m.params.request.method, path: new URL(m.params.request.url).pathname });
    });
    for (const domain of ["Page", "Runtime", "Log", "Network"]) await send(`${domain}.enable`, {}, sessionId);
    const run = async (expression: string) => {
      const r = await send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true }, sessionId);
      if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text);
      return r.result.value;
    };
    const text = () => run("document.body?.innerText ?? ''") as Promise<string>;
    const until = async (check: () => Promise<unknown>, what: string, ms = 8_000) => {
      const end = Date.now() + ms;
      for (;;) {
        try { const v = await check(); if (v) return v; } catch { /* the page is changing */ }
        if (Date.now() > end) throw new Error(`Timed out waiting for ${what}. The page shows:\n${(await text().catch(() => "")).slice(0, 2500)}`);
        await wait(100);
      }
    };
    /** Finds what a person would look for: a button, link or box by its words, or a field by its label. */
    const FIND = `(words, kind) => {
      const clean = (s) => (s ?? "").replace(/\\s+/g, " ").trim();
      const seen = (e) => e.getClientRects().length > 0;
      if (kind === "click" && words.startsWith("css:")) return document.querySelector(words.slice(4));
      const all = [...document.querySelectorAll(kind === "field" ? "label" : "button, a, label, [role=radio]")].filter(seen);
      const hit = all.find((e) => clean(e.innerText) === words) ?? all.find((e) => clean(e.innerText).startsWith(words));
      return kind === "field" ? hit?.control : hit; }`;
    const page = {
      problems, requests, run, text,
      go: async (to: string) => { await send("Page.navigate", { url: origin + to }, sessionId); await until(() => run("document.readyState === 'complete' && document.querySelector('#root')?.childElementCount > 0"), `${to} to open`); },
      sees: (words: string, ms?: number) => until(async () => (await text()).toLowerCase().includes(words.toLowerCase()), `"${words}"`, ms),
      gone: (words: string) => until(async () => !(await text()).toLowerCase().includes(words.toLowerCase()), `"${words}" to go away`),
      /**
       * A real mouse click in the middle of the element, so something lying on top of it makes the test fail.
       * If the page moved in the last moment, the click lands beside the element. That is noticed and the click repeated;
       * one that arrived is never repeated, so a button that doesn't work still makes the test fail.
       */
      click: async (words: string) => {
        const find = `(${FIND})(${JSON.stringify(words)}, "click")`;
        await until(async () => {
          // While the page is still loading, things move: click only when the element stands still. The site scrolls smoothly,
          // so without "instant" it also stands still before the scrolling has begun. A label is as disabled as its box.
          const spot = await run(`(async () => { const e = ${find}; if (!e || (e.control ?? e).disabled) return null; e.scrollIntoView({ block: "center", behavior: "instant" }); const was = e.getClientRects()[0]; await new Promise((r) => setTimeout(r, 150)); const r = e.getClientRects()[0]; if (!r || r.x !== was.x || r.y !== was.y || (e.control ?? e).disabled) return null; const x = r.x + r.width / 2, y = r.y + r.height / 2; const top = document.elementFromPoint(x, y); if (!top || !e.contains(top)) return null;
            window.testClick = "missed"; const heard = (event) => { if (e.contains(event.target)) window.testClick = "arrived"; }; window.addEventListener("click", heard, { capture: true, once: true }); return { x, y }; })()`) as { x: number; y: number } | null;
          if (!spot) return false;
          for (const type of ["mousePressed", "mouseReleased"]) await send("Input.dispatchMouseEvent", { type, ...spot, button: "left", clickCount: 1 }, sessionId);
          // Nothing to read any more: the click opened another page.
          for (let i = 0; i < 5; i++) { if (await run("window.testClick").catch(() => undefined) !== "missed") return true; await wait(50); }
          return false;
        }, `"${words}" to click`);
      },
      type: async (label: string, value: string) => {
        await until(() => run(`(() => { const e = (${FIND})(${JSON.stringify(label)}, "field"); if (!e) return false; e.focus(); e.select?.(); return document.activeElement === e; })()`), `the field "${label}"`);
        await send("Input.insertText", { text: value }, sessionId);
      },
      /** Types into whatever has the focus. */
      write: (value: string) => send("Input.insertText", { text: value }, sessionId),
      picture: async (file: string) => writeFileSync(file, Buffer.from((await send("Page.captureScreenshot", { format: "png" }, sessionId)).data, "base64")),
      size: (width: number, height: number) => send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: width < 600 }, sessionId),
    };
    return page;
  }
  const close = async () => {
    const ended = new Promise((r) => child.once("exit", r));
    await Promise.race([send("Browser.close").catch(() => {}), wait(2000)]);
    await Promise.race([ended, wait(3000)]); child.kill();
    try { rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); } catch { /* the system cleans its temporary folder */ }
  };
  return { person, close };
}
export type Page = Awaited<ReturnType<Awaited<ReturnType<typeof openBrowser>>["person"]>>;
