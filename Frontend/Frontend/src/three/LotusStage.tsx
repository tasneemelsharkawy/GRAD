import { useEffect, useRef, type RefObject } from "react";
import { PerspectiveCamera, Scene, WebGLRenderer } from "three";
import { forcedTier, QUALITY, type Tier } from "./quality";
import { createLotusRig } from "./rig";

type Props = {
  tier: Exclude<Tier, "static">;
  journey: RefObject<HTMLDivElement | null>;
  onReady: () => void;
  onFail: () => void;
};

/**
 * Owns the canvas and the render loop. We drive requestAnimationFrame ourselves so it
 * can be capped, paused when off-screen or hidden, and stepped down on slow devices.
 */
export default function LotusStage({ tier, journey, onReady, onFail }: Props) {
  const host = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const container = host.current!;
    const journeyElement = journey.current!;
    const quality = QUALITY[tier];

    // A fresh canvas per mount: a disposed WebGL context can't be reused.
    const canvas = document.createElement("canvas");
    container.appendChild(canvas);

    let renderer: WebGLRenderer;
    try {
      renderer = new WebGLRenderer({ canvas, alpha: true, antialias: true, powerPreference: "low-power" });
    } catch (error) {
      console.warn("3D unavailable, using the static artwork.", error);
      canvas.remove();
      onFail();
      return;
    }
    const scene = new Scene();
    const camera = new PerspectiveCamera(35, 1, 0.1, 60);
    camera.position.z = 10;
    const rig = createLotusRig(quality, journeyElement);
    scene.add(rig.root);

    let disposed = false;
    let frame = 0;
    let visible = true;
    let dpr = Math.min(window.devicePixelRatio || 1, quality.maxDpr);
    let width = 1;
    let height = 1;

    const setSize = () => {
      width = container.clientWidth || 1;
      height = container.clientHeight || 1;
      renderer.setPixelRatio(dpr);
      renderer.setSize(width, height, false);
      camera.aspect = width / height;
      camera.updateProjectionMatrix();
    };

    const render = (now: number) => {
      const delta = lastRender ? Math.min((now - lastRender) / 1000, 0.1) : 1 / 60;
      lastRender = now;
      rig.update({ camera, width, height, dpr, canvas }, delta);
      renderer.render(scene, camera);
    };

    // Performance watchdog state.
    let last = 0;
    let lastRender = 0;
    let samples = 0;
    let total = 0;
    let warmup = 60;
    const watch = forcedTier() === null;

    const loop = (now: number) => {
      frame = requestAnimationFrame(loop);
      const delta = last ? now - last : 16;
      last = now;

      if (warmup > 0) warmup--;
      else if (watch) {
        total += Math.min(delta, 250); // `last` is reset on resume, so pauses are not counted
        if (++samples === 90) {
          if (total / samples > 40) {
            // Under ~25fps: lower the resolution first, then give up on 3D.
            if (dpr > 0.75) {
              dpr = Math.max(0.75, dpr - 0.35);
              setSize();
              warmup = 30;
            } else onFail();
          }
          samples = total = 0;
        }
      }

      if (now - lastRender < 1000 / quality.fps - 2) return;
      render(now);
    };

    const sync = () => {
      const shouldRun = visible && !document.hidden && !disposed;
      if (shouldRun && !frame) {
        last = 0;
        warmup = Math.max(warmup, 20);
        frame = requestAnimationFrame(loop);
      } else if (!shouldRun && frame) {
        cancelAnimationFrame(frame);
        frame = 0;
      }
    };

    // Reveals the canvas once it is drawn. Runs from the first frame, or from the timer below if frames have not started.
    let revealed = false;
    const reveal = () => {
      if (revealed) return;
      revealed = true;
      window.clearInterval(stall);
      onReady();
    };

    // Safety net: if animation frames stall (a background or embedded tab, for example), draw and reveal on a timer, so the opening never waits for input.
    // The first draw and the opening ignore visibility: some embedded previews report the page as hidden until the first input.
    const mountedAt = performance.now();
    const stall = window.setInterval(() => {
      if (disposed) return;
      if (!revealed) {
        render(performance.now());
        reveal();
        sync();
      } else if (performance.now() - lastRender > 250 && (performance.now() - mountedAt < 6000 || (visible && !document.hidden))) {
        render(performance.now());
      }
    }, 100);

    const onContextLost = (event: Event) => {
      event.preventDefault();
      if (!disposed) onFail();
    };
    canvas.addEventListener("webglcontextlost", onContextLost);

    const resize = new ResizeObserver(setSize);
    const intersection = new IntersectionObserver(([entry]) => {
      visible = entry.isIntersecting;
      sync();
    });

    setSize();
    const disconnect = rig.connect();
    resize.observe(container);
    intersection.observe(container);
    document.addEventListener("visibilitychange", sync);
    // First frame compiles the shaders; reveal the canvas once it is drawn.
    const first = requestAnimationFrame((now) => {
      render(now);
      reveal();
      sync();
    });

    return () => {
      disposed = true;
      cancelAnimationFrame(first);
      cancelAnimationFrame(frame);
      window.clearInterval(stall);
      disconnect();
      resize.disconnect();
      intersection.disconnect();
      document.removeEventListener("visibilitychange", sync);
      canvas.removeEventListener("webglcontextlost", onContextLost);
      rig.dispose();
      renderer.dispose();
      renderer.forceContextLoss();
      canvas.remove();
    };
  }, [tier, journey, onReady, onFail]);

  return <div ref={host} style={{ width: "100%", height: "100%" }} />;
}
