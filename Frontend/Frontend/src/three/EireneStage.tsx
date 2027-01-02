import { useEffect, useRef } from "react";
import type { RefObject } from "react";
import { PerspectiveCamera, Scene, WebGLRenderer } from "three";
import { createEirene } from "./eirene";
import type { EirenePose } from "./eirene";

/** What the chat tells her. Read every frame from a ref, so writing never waits for the 3D and nothing here renders React again. */
export type EireneWish = { pose: EirenePose; watching: boolean; pen: { x: number; y: number } | null; plays: { wave: number; joy: number } };

const VIEW = 5.1; // how much of her world fits in the height of the strip
const FPS = 30;

/**
 * The canvas Eirene flies in. Gentle on the graphics card: 30 pictures a second at most, a small canvas, no shadows or effects, and
 * nothing at all while the page or the strip is out of sight. On a slow computer the resolution goes down first.
 */
export default function EireneStage({ wish, onFail }: { wish: RefObject<EireneWish>; onFail: () => void }) {
  const host = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const container = host.current!, canvas = document.createElement("canvas");
    container.appendChild(canvas);
    let renderer: WebGLRenderer;
    try { renderer = new WebGLRenderer({ canvas, alpha: true, antialias: true, powerPreference: "low-power" }); }
    catch { canvas.remove(); onFail(); return; }
    const scene = new Scene(), camera = new PerspectiveCamera(22, 1, 0.1, 60), eirene = createEirene();
    camera.position.set(0, -0.05, VIEW / 2 / Math.tan((11 * Math.PI) / 180));
    scene.add(eirene.root);

    const calm = window.matchMedia("(prefers-reduced-motion: reduce)");
    let dpr = Math.min(window.devicePixelRatio || 1, 1.5), width = 1, height = 1, visible = true, frame = 0, last = 0;
    let goal = 0, moveAt = 0, mouse: { x: number; y: number; at: number } | null = null;
    const played = { ...wish.current.plays };
    const size = () => {
      width = container.clientWidth || 1; height = container.clientHeight || 1;
      renderer.setPixelRatio(dpr); renderer.setSize(width, height, false);
      camera.aspect = width / height; camera.updateProjectionMatrix();
    };
    /** From a place on the screen to her world. */
    const place = (x: number, y: number, box: DOMRect) => ({ x: ((x - box.left) / width - 0.5) * VIEW * camera.aspect, y: (0.5 - (y - box.top) / height) * VIEW });

    const draw = (now: number, still = false) => {
      const dt = Math.min((now - last) / 1000, 0.1); last = now;
      const { pose, watching, pen, plays } = wish.current, box = container.getBoundingClientRect();
      const room = Math.max(0, (VIEW * camera.aspect) / 2 - 1.75);
      const target = pen && place(pen.x, pen.y, box), pointer = mouse && now - mouse.at < 4000 ? place(mouse.x, mouse.y, box) : null;
      // Beside the text that is being written, so that she looks at it from above. Otherwise a new place now and then.
      if (target) { goal = target.x - 0.9 * Math.sign(target.x || 1); moveAt = now + 2500; }
      else if (still) goal = 0;
      else if (now > moveAt) { goal = (Math.random() * 2 - 1) * room; moveAt = now + 5000 + Math.random() * 4000; }
      for (const kind of ["wave", "joy"] as const) if (plays[kind] !== played[kind]) { played[kind] = plays[kind]; if (!still) eirene.play(kind); }
      // What is written comes first, then the suggestions above her, then the mouse.
      const look = target ?? (pose === "pointing" && !pointer ? { x: 0, y: 3 } : pointer);
      eirene.update({ x: Math.max(-room, Math.min(room, goal)), look, watching, pose }, dt, still);
      renderer.render(scene, camera);
    };

    let slow = 0, seen = 0, lastTick = 0;
    const loop = (now: number) => {
      frame = requestAnimationFrame(loop);
      if (lastTick) { slow += Math.min(now - lastTick, 200); if (++seen === 90) { if (slow / seen > 40 && dpr > 0.75) { dpr = Math.max(0.75, dpr - 0.35); size(); } slow = seen = 0; } }
      lastTick = now;
      if (now - last >= 1000 / FPS - 3) draw(now);
    };
    let gentle = 0;
    const sync = () => {
      const run = visible && !document.hidden;
      cancelAnimationFrame(frame); window.clearInterval(gentle); frame = gentle = 0; last = performance.now(); lastTick = 0;
      if (!run) return;
      if (calm.matches) { draw(last, true); gentle = window.setInterval(() => draw(performance.now(), true), 250); } // she changes her pose but doesn't float
      else frame = requestAnimationFrame(loop);
    };
    const move = (e: PointerEvent) => { mouse = { x: e.clientX, y: e.clientY, at: performance.now() }; };
    const lost = (e: Event) => { e.preventDefault(); onFail(); };
    const resize = new ResizeObserver(() => { size(); draw(performance.now(), calm.matches); });
    const sight = new IntersectionObserver(([entry]) => { visible = entry!.isIntersecting; sync(); });
    size(); last = performance.now(); draw(last, calm.matches); sync();
    resize.observe(container); sight.observe(container);
    canvas.addEventListener("webglcontextlost", lost); calm.addEventListener("change", sync);
    document.addEventListener("visibilitychange", sync); window.addEventListener("pointermove", move, { passive: true });
    return () => {
      cancelAnimationFrame(frame); window.clearInterval(gentle); resize.disconnect(); sight.disconnect();
      canvas.removeEventListener("webglcontextlost", lost); calm.removeEventListener("change", sync);
      document.removeEventListener("visibilitychange", sync); window.removeEventListener("pointermove", move);
      eirene.dispose(); renderer.dispose(); renderer.forceContextLoss(); canvas.remove();
    };
  }, [wish, onFail]);
  return <div ref={host} className="ei-stage" />;
}
