/** Places the lotus on screen and animates it from scroll position, cursor and UI signals. */
import { Group, MathUtils, type PerspectiveCamera, type ShaderMaterial } from "three";
import type { Quality } from "./quality";
import { createFloatingPetals, createFlower, createHalo, createReceptacle, createSparkles } from "./lotus";
import { signals } from "./signals";

/** One pose per section: About, Features, Resources, FAQ. */
const POSES = [
  { bloom: 0.95, pitch: 0.36, yaw: 0.0 }, // the artwork's open flower
  { bloom: 1.0, pitch: 1.0, yaw: 1.1 }, // seen from above, like a mandala
  { bloom: 1.05, pitch: 0.28, yaw: 2.3 }, // opens further, turned to the side
  { bloom: 0.5, pitch: 0.3, yaw: 3.2 }, // settles towards a calm bud
];

/** Camera distance and field of view, as set up in LotusStage. */
const CAMERA_Z = 10;
const HALF_FOV = MathUtils.degToRad(35 / 2);

/** World width that the flower plus loose petals occupy at scale 1. */
const LOTUS_SPAN = 5.05;
/** The landing hero's lotus is drawn a little larger, so it reads as the centrepiece of its column. */
const LANDING_SCALE = 1.0; // tuned for the high, top-down hero angle, which is wider than the side view
/** The landing hero starts as a closed bud, seen from above, and opens as the page loads. */
const HERO_BUD = 0.0;
const HERO_PITCH = 1.0;

type Pose = (typeof POSES)[number] & { x: number; y: number; width: number };

export type FrameState = { camera: PerspectiveCamera; width: number; height: number; dpr: number; canvas: HTMLCanvasElement };

export function createLotusRig(quality: Quality, journey: HTMLElement) {
  const root = new Group();
  const lotus = new Group(); // position + scale
  const tilt = new Group(); // viewing angle
  const spin = new Group(); // rotation about the flower's own axis

  const flower = createFlower(quality.petalSegments);
  const floating = createFloatingPetals(quality.floating);
  const sparkles = createSparkles(quality.sparkles);
  const halo = createHalo();
  spin.add(flower, createReceptacle());
  tilt.add(spin);
  lotus.add(halo, tilt);
  // The loose petals belong to the screen, not the flower: they drift across the whole view.
  root.add(lotus, sparkles, floating);

  const materials = [flower, floating, sparkles, halo].map((object) => object.material as ShaderMaterial);
  const [flowerMaterial, floatingMaterial, sparkleMaterial, haloMaterial] = materials;

  // Layout is measured on resize only, never inside the render loop.
  let tops: number[] = [];
  let slots: { x: number; y: number; width: number }[] = [];
  let compact = false;
  let journeyTop = 0;
  // Single-pose mode (landing hero): one static lotus in one slot, with no scroll sections.
  let single = false;

  const measure = () => {
    compact = window.innerWidth < 1024;
    journeyTop = journey.getBoundingClientRect().top + window.scrollY;
    const sections = Array.from(journey.querySelectorAll<HTMLElement>("section"));
    if (sections.length === 0) {
      single = true;
      compact = false;
      const origin = journey.getBoundingClientRect();
      const box = journey.querySelector<HTMLElement>("[data-lotus-slot]")!.getBoundingClientRect();
      tops = [0];
      slots = [{ x: box.left - origin.left + box.width / 2, y: box.top - origin.top + box.height / 2, width: box.width }];
      return;
    }
    single = false;
    tops = sections.map((section) => section.offsetTop);
    slots = sections.map((section) => {
      const slot = section.querySelector<HTMLElement>("[data-lotus-slot]")!;
      // Position of the slot on screen when its section is at the top of the viewport.
      return { x: slot.offsetLeft + slot.offsetWidth / 2, y: slot.offsetTop + slot.offsetHeight / 2, width: slot.offsetWidth };
    });
  };

  const pointer = { x: 0, y: 0, active: false };
  const eased = { x: 0, y: 0 };
  let click = 0;

  // Drag to turn: the flower follows the pointer while held, then coasts and settles.
  // Only presses that start on the flower count, so page scrolling is never captured.
  // Horizontal drag turns the flower about its stem (yaw); vertical drag tips it over (tilt). Both are unbounded, so it turns a full 360°.
  const drag = {
    active: false, id: -1, startX: 0, startY: 0, lastX: 0, lastY: 0, moved: 0,
    pending: 0, pendingY: 0, angle: 0, velocity: 0, tilt: 0, tiltVelocity: 0,
  };
  const DRAG_RATE = 0.008; // radians per pixel of pointer travel

  const onPointerMove = (event: PointerEvent) => {
    pointer.x = event.clientX;
    pointer.y = event.clientY;
    pointer.active = event.pointerType !== "touch";
  };
  const onPointerLeave = () => (pointer.active = false);

  let centre = { x: 0, y: 0, radius: 0 };
  // Shows a grab hand over the flower; a grabbing hand while it is held.
  const setCursor = (cursor: string) => {
    if (journey.style.cursor !== cursor) journey.style.cursor = cursor;
  };
  const hitsFlower = (clientX: number, clientY: number) => {
    let x = clientX;
    let y = clientY;
    if (single) {
      const origin = journey.getBoundingClientRect();
      x -= origin.left;
      y -= origin.top;
    } else if (compact) y = clientY + window.scrollY - (journeyTop + 96);
    return Math.hypot(x - centre.x, y - centre.y) < centre.radius;
  };

  const onClick = (event: MouseEvent) => {
    // Clicking or tapping the flower itself makes it breathe and turn.
    if ((event.target as Element).closest("a, button, summary, .card, details")) return;
    // A drag that ends on the flower is not also a click.
    if (drag.moved > 6) return;
    if (hitsFlower(event.clientX, event.clientY)) {
      signals.pulse = 1.2;
      click += 0.9;
    }
  };

  const onPointerDown = (event: PointerEvent) => {
    if (!event.isPrimary || (event.pointerType === "mouse" && event.button !== 0)) return;
    if ((event.target as Element).closest("a, button, summary, .card, details")) return;
    if (!hitsFlower(event.clientX, event.clientY)) return;
    drag.active = true;
    drag.id = event.pointerId;
    drag.startX = drag.lastX = event.clientX;
    drag.startY = drag.lastY = event.clientY;
    drag.moved = 0;
    drag.pending = 0;
    drag.pendingY = 0;
    journey.classList.add("is-dragging"); // stops the page text from being selected while the flower is turned
    setCursor("grabbing");
  };

  const onDragMove = (event: PointerEvent) => {
    if (!drag.active || event.pointerId !== drag.id) return;
    drag.pending += (event.clientX - drag.lastX) * DRAG_RATE;
    drag.pendingY += (event.clientY - drag.lastY) * DRAG_RATE;
    drag.lastX = event.clientX;
    drag.lastY = event.clientY;
    drag.moved = Math.hypot(event.clientX - drag.startX, event.clientY - drag.startY);
  };

  const onDragEnd = (event: PointerEvent) => {
    if (!drag.active || event.pointerId !== drag.id) return;
    drag.active = false;
    journey.classList.remove("is-dragging");
    setCursor("");
  };

  const onHover = (event: PointerEvent) => {
    if (drag.active || event.pointerType === "touch") return;
    if ((event.target as Element).closest("a, button, summary, .card, details")) return setCursor("");
    setCursor(hitsFlower(event.clientX, event.clientY) ? "grab" : "");
  };

  const connect = () => {
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(journey);
    window.addEventListener("click", onClick);
    // Passive and never prevents default, so vertical scrolling is unaffected.
    window.addEventListener("pointerdown", onPointerDown, { passive: true });
    window.addEventListener("pointermove", onDragMove, { passive: true });
    window.addEventListener("pointerup", onDragEnd);
    window.addEventListener("pointercancel", onDragEnd);
    window.addEventListener("pointermove", onHover, { passive: true });
    if (quality.pointer) {
      window.addEventListener("pointermove", onPointerMove, { passive: true });
      document.documentElement.addEventListener("pointerleave", onPointerLeave);
    }
    return () => {
      observer.disconnect();
      window.removeEventListener("click", onClick);
      window.removeEventListener("pointerdown", onPointerDown);
      window.removeEventListener("pointermove", onDragMove);
      window.removeEventListener("pointerup", onDragEnd);
      window.removeEventListener("pointercancel", onDragEnd);
      window.removeEventListener("pointermove", onHover);
      window.removeEventListener("pointermove", onPointerMove);
      document.documentElement.removeEventListener("pointerleave", onPointerLeave);
    };
  };

  /** Blend the two poses on either side of the current scroll position. */
  const target = (width: number, height: number) => {
    const scroll = window.scrollY - journeyTop;
    if (single) {
      // Landing hero: seen from above, opening from a closed bud as the page loads, and a little further as the visitor scrolls.
      const progress = MathUtils.smoothstep(MathUtils.clamp(window.scrollY / (window.innerHeight * 0.8), 0, 1), 0, 1);
      return {
        pose: { ...POSES[0], pitch: HERO_PITCH, bloom: MathUtils.lerp(POSES[0].bloom, 1.05, progress), ...slots[0] } as Pose,
        blend: 0,
      };
    }
    if (compact) {
      // Tablet / mobile: a hero lotus that gently folds as it scrolls away.
      const t = MathUtils.clamp(window.scrollY / (height * 1.3), 0, 1);
      const pose: Pose = {
        x: width / 2,
        y: height / 2,
        width: Math.min(width * 0.94, height * 1.55),
        bloom: POSES[0].bloom - t * 0.4,
        pitch: POSES[0].pitch + t * 0.45,
        yaw: t * 1.6,
      };
      return { pose, blend: 0 };
    }
    let i = 0;
    while (i < tops.length - 2 && scroll >= tops[i + 1]) i++;
    const raw = MathUtils.clamp((scroll - tops[i]) / Math.max(1, tops[i + 1] - tops[i]), 0, 1);
    const t = MathUtils.smoothstep(raw, 0.08, 0.92);
    const a = { ...POSES[i], ...slots[i] };
    const b = { ...POSES[i + 1], ...slots[i + 1] };
    const pose = Object.fromEntries(
      Object.keys(a).map((key) => [key, MathUtils.lerp(a[key as keyof Pose], b[key as keyof Pose], t)]),
    ) as Pose;
    return { pose, blend: Math.sin(Math.PI * t) };
  };

  let current: Pose | null = null;
  let time = 0;
  let intro = 0;
  let introStart = -1;
  let turn = 0;
  let pulse = 0;
  let opacity = -1;
  // Idle rotation is an accumulator so it can pause while dragged and ease back in afterwards.
  let autoAngle = 0;
  let autoGain = 1;

  const update = ({ camera, width, height, dpr, canvas }: FrameState, delta: number) => {
    if (slots.length === 0) return;
    time += delta;
    // The bud holds briefly, then opens in under two seconds. Timed on the clock, so it does not wait for frames.
    if (introStart < 0) introStart = performance.now();
    intro = MathUtils.clamp((performance.now() - introStart - 300) / 1800, 0, 1);
    const open = 1 - Math.pow(1 - intro, 3);

    const { pose, blend } = target(width, height);
    current ??= { ...pose };
    for (const key of Object.keys(pose) as (keyof Pose)[]) {
      current[key] = MathUtils.damp(current[key], pose[key], 5, delta);
    }

    signals.pulse = MathUtils.damp(signals.pulse, 0, 1.6, delta);
    pulse = MathUtils.damp(pulse, signals.pulse, 6, delta);
    turn = MathUtils.damp(turn, click, 2.5, delta);

    // Screen pixels → world units at the z = 0 plane.
    const unit = (2 * 10 * Math.tan(MathUtils.degToRad(35 / 2))) / height;
    const scale = ((current.width * unit) / LOTUS_SPAN) * (single ? LANDING_SCALE : 1);
    lotus.position.set((current.x - width / 2) * unit, -(current.y - height / 2) * unit, 0);
    lotus.position.y += Math.sin(time * 0.6) * 0.05 * scale;
    lotus.scale.setScalar(scale * (0.9 + 0.1 * open) * (1 + pulse * 0.035));
    centre = { x: current.x, y: current.y, radius: current.width * 0.32 };

    const nx = pointer.active ? (pointer.x / window.innerWidth) * 2 - 1 : 0;
    const ny = pointer.active ? (pointer.y / window.innerHeight) * 2 - 1 : 0;
    eased.x = MathUtils.damp(eased.x, nx, 3, delta);
    eased.y = MathUtils.damp(eased.y, ny, 3, delta);

    // Idle turn pauses while the visitor holds the flower, then resumes gradually.
    autoGain = MathUtils.damp(autoGain, drag.active ? 0 : 1, drag.active ? 4 : 0.6, delta);
    autoAngle += delta * 0.07 * autoGain;

    const rate = Math.max(delta, 1 / 120);
    if (drag.active) {
      drag.angle += drag.pending;
      drag.tilt += drag.pendingY;
      drag.velocity = MathUtils.clamp(MathUtils.damp(drag.velocity, drag.pending / rate, 10, delta), -8, 8);
      drag.tiltVelocity = MathUtils.clamp(MathUtils.damp(drag.tiltVelocity, drag.pendingY / rate, 10, delta), -8, 8);
    } else {
      // Release: coast on the last velocities and let them settle.
      drag.angle += drag.velocity * delta;
      drag.tilt += drag.tiltVelocity * delta;
      drag.velocity = MathUtils.damp(drag.velocity, 0, 2.2, delta);
      drag.tiltVelocity = MathUtils.damp(drag.tiltVelocity, 0, 2.2, delta);
    }
    drag.pending = 0;
    drag.pendingY = 0;

    tilt.rotation.set(current.pitch + eased.y * 0.16 + drag.tilt, 0, eased.x * -0.08);
    spin.rotation.y = current.yaw + autoAngle + drag.angle + eased.x * 0.45 + turn;

    // A slight camera drift gives the sparkles real parallax.
    camera.position.x = eased.x * 0.22;
    camera.position.y = -eased.y * 0.14;

    flowerMaterial.uniforms.uTime.value = time;
    // The hero opens from the bud over the intro; elsewhere the bloom scales in with the intro.
    const bloomNow = single ? MathUtils.lerp(HERO_BUD, current.bloom, open) : current.bloom * open;
    flowerMaterial.uniforms.uBloom.value = Math.min(1.12, bloomNow + pulse * 0.08);
    flowerMaterial.uniforms.uGlow.value = pulse;
    // The loose petals drift in screen space, so their bounds and the cursor are given in screen units.
    const halfHeight = CAMERA_Z * Math.tan(HALF_FOV);
    floatingMaterial.uniforms.uTime.value = time;
    floatingMaterial.uniforms.uHalf.value.set(halfHeight * (width / height), halfHeight);
    floatingMaterial.uniforms.uGlow.value = pulse;
    if (pointer.active) {
      // The landing canvas scrolls with the page, so the pointer is taken relative to it.
      const origin = single ? journey.getBoundingClientRect() : { left: 0, top: 0 };
      const px = pointer.x - origin.left;
      const py = pointer.y - origin.top;
      floatingMaterial.uniforms.uPointer.value.set((px / width) * 2 - 1, -((py / height) * 2 - 1));
    } else floatingMaterial.uniforms.uPointer.value.set(99, 99);
    sparkleMaterial.uniforms.uTime.value = time;
    sparkleMaterial.uniforms.uDpr.value = dpr;
    haloMaterial.uniforms.uStrength.value = 0.34 + pulse * 0.2;

    // Fade back while content is passing over the flower, so text stays readable.
    const next = Math.round((1 - blend * 0.6) * 50) / 50;
    if (next !== opacity) {
      opacity = next;
      canvas.style.setProperty("--lotus-opacity", String(next));
    }
  };

  const dispose = () => {
    root.traverse((object) => {
      const mesh = object as { geometry?: { dispose(): void }; material?: { dispose(): void } };
      mesh.geometry?.dispose();
      mesh.material?.dispose();
    });
  };

  return { root, update, connect, dispose };
}
