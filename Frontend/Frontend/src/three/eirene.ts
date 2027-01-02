import {
  AmbientLight, BufferAttribute, BufferGeometry, CanvasTexture, CatmullRomCurve3, Color, DirectionalLight, DoubleSide, ExtrudeGeometry, Group, HemisphereLight,
  Mesh, MeshBasicMaterial, MeshStandardMaterial, PlaneGeometry, SRGBColorSpace, Shape, SphereGeometry, TorusGeometry, TubeGeometry, Vector3,
} from "three";

/*
 * Eirene in 3D, built from simple shapes after her picture: a hood with a dark glass face, glowing eyes, ears, a scarf, the brain
 * badge, two arms and a ghost's tail. About 16,000 triangles and no model file to download. Everything that moves is moved in update().
 */

export type EirenePose = "idle" | "reading" | "pointing" | "worried";
/** Where she should be and look, in her own units: x and y from the middle of the strip. Null: at the person in front of the screen. */
export type EireneGoal = { x: number; look: { x: number; y: number } | null; watching: boolean; pose: EirenePose };

const CYAN = "#6ff0fb", DEEP = "#1f7f9c", PALE = "#dfe5ff", LILAC = "#9a97d8", NIGHT = "#070a1f";

/** A colour that changes from the bottom to the top of a shape. */
function gradient<T extends BufferGeometry>(geometry: T, bottom: string, top: string, sharp = 1): T {
  geometry.computeBoundingBox();
  const { min, max } = geometry.boundingBox!, at = geometry.attributes.position!, colors = new Float32Array(at.count * 3);
  const a = new Color(bottom), b = new Color(top), c = new Color();
  for (let i = 0; i < at.count; i++) c.lerpColors(a, b, Math.min(1, Math.max(0, ((at.getY(i) - min.y) / (max.y - min.y) - 0.5) * sharp + 0.5))).toArray(colors, i * 3);
  geometry.setAttribute("color", new BufferAttribute(colors, 3));
  return geometry;
}
const ball = (x: number, y: number, z: number, detail = 32) => new SphereGeometry(1, detail, detail * 0.75).scale(x, y, z);

/** A leaf from (0, 0) to its tip, for the ears and the end of the scarf. */
function leaf(length: number, width: number, bend: number, depth: number) {
  const shape = new Shape();
  shape.moveTo(0, -width * 0.35);
  shape.bezierCurveTo(length * 0.3, -width * 0.9 + bend, length * 0.75, -width * 0.3 + bend, length, bend + width * 0.45);
  shape.bezierCurveTo(length * 0.6, width * 0.95 + bend * 0.5, length * 0.2, width * 0.8, 0, width * 0.35);
  shape.closePath();
  return new ExtrudeGeometry(shape, { depth, bevelEnabled: true, bevelSize: 0.05, bevelThickness: 0.06, bevelSegments: 3, curveSegments: 10 }).translate(0, 0, -depth / 2);
}

function badge() {
  const canvas = document.createElement("canvas"); canvas.width = canvas.height = 128;
  const g = canvas.getContext("2d")!;
  g.strokeStyle = CYAN; g.lineWidth = 6.5; g.lineCap = g.lineJoin = "round"; g.shadowColor = CYAN; g.shadowBlur = 8;
  for (const side of [1, -1]) {
    g.save(); g.translate(64, 0); g.scale(side, 1);
    g.beginPath(); g.moveTo(2, 20); g.bezierCurveTo(14, 8, 30, 14, 30, 26); g.bezierCurveTo(46, 28, 48, 44, 42, 50); g.bezierCurveTo(52, 60, 46, 76, 34, 78); g.bezierCurveTo(32, 90, 16, 94, 2, 112); g.stroke();
    g.beginPath(); g.moveTo(14, 36); g.bezierCurveTo(26, 34, 28, 46, 18, 50); g.moveTo(14, 70); g.bezierCurveTo(20, 60, 32, 62, 34, 56); g.stroke();
    g.restore();
  }
  g.beginPath(); g.moveTo(64, 18); g.lineTo(64, 112); g.stroke();
  const texture = new CanvasTexture(canvas); texture.colorSpace = SRGBColorSpace; return texture;
}

/** The tail: rings along a curve, moved a little every frame. */
function createTail() {
  const RINGS = 18, SIDES = 14, geometry = new BufferGeometry();
  const at = new Float32Array((RINGS + 1) * SIDES * 3), colors = new Float32Array(at.length), index: number[] = [];
  const top = new Color(LILAC), end = new Color(CYAN), c = new Color();
  for (let r = 0; r <= RINGS; r++) for (let s = 0; s < SIDES; s++) {
    c.lerpColors(top, end, Math.min(1, (r / RINGS) * 1.5)).toArray(colors, (r * SIDES + s) * 3);
    if (r < RINGS) { const a = r * SIDES + s, b = r * SIDES + ((s + 1) % SIDES); index.push(a, b, a + SIDES, b, b + SIDES, a + SIDES); }
  }
  geometry.setAttribute("position", new BufferAttribute(at, 3)); geometry.setAttribute("color", new BufferAttribute(colors, 3)); geometry.setIndex(index);
  const update = (time: number, drag: number) => {
    for (let r = 0; r <= RINGS; r++) {
      const t = r / RINGS, sway = Math.sin(time * 2.1 - t * 3.2) * 0.16 * t;
      const x = -Math.sin(t * Math.PI * 1.25) * 0.24 + t * t * 0.42 + sway - drag * t * t * 0.9, y = -t * 1.5, z = Math.cos(time * 1.7 - t * 3) * 0.1 * t - t * 0.12;
      const radius = 0.56 * (1 - t) ** 0.85 * (1 + 0.14 * Math.sin(t * Math.PI)) + 0.015;
      for (let s = 0; s < SIDES; s++) { const angle = (s / SIDES) * Math.PI * 2; at.set([x + Math.cos(angle) * radius, y, z + Math.sin(angle) * radius * 0.9], (r * SIDES + s) * 3); }
    }
    geometry.attributes.position!.needsUpdate = true; geometry.computeVertexNormals();
  };
  update(0, 0);
  return { geometry, update };
}

const FACE = { x: 0.86, y: 0.67, z: 0.5, at: 0.56 };

export function createEirene() {
  const root = new Group(), body = new Group(), head = new Group(); // root flies, body leans, head looks
  const painted = new MeshStandardMaterial({ vertexColors: true, roughness: 0.5, metalness: 0.02, side: DoubleSide });
  const glass = new MeshStandardMaterial({ color: NIGHT, roughness: 0.16, metalness: 0.3 });
  const navy = new MeshStandardMaterial({ color: "#161c45", roughness: 0.4 });
  const inner = new MeshStandardMaterial({ color: "#1d4464", roughness: 0.7 });
  const light = new MeshBasicMaterial({ color: CYAN });
  const faint = new MeshBasicMaterial({ color: CYAN, transparent: true, opacity: 0.75 });
  const picture = badge(), sign = new MeshBasicMaterial({ map: picture, transparent: true, depthWrite: false });
  const add = (parent: Group, geometry: BufferGeometry, material: MeshStandardMaterial | MeshBasicMaterial, x = 0, y = 0, z = 0) => { const mesh = new Mesh(geometry, material); mesh.position.set(x, y, z); parent.add(mesh); return mesh; };

  root.add(new AmbientLight("#b9c4ff", 0.7), new HemisphereLight("#f4f6ff", "#3aa7c4", 1.5));
  const sun = new DirectionalLight("#ffffff", 2.1); sun.position.set(-3, 5, 6);
  const rim = new DirectionalLight("#55e6ff", 2.2); rim.position.set(4, 1, -4);
  root.add(sun, rim, body);

  /* ---- head ---- */
  head.position.set(0, 0.62, 0); head.rotation.order = "YXZ"; body.add(head);
  add(head, gradient(ball(1.1, 0.97, 0.98, 40), LILAC, PALE, 1.5), painted);
  add(head, ball(FACE.x, FACE.y, FACE.z, 40), glass, 0, -0.06, FACE.at);
  const loop = add(head, gradient(new TorusGeometry(0.27, 0.05, 10, 28, Math.PI * 1.15), LILAC, PALE), painted, 0.42, 0.92, -0.05); loop.rotation.z = -0.75;
  const ears = [-1, 1].map((side) => {
    const ear = new Group(); ear.position.set(side * 0.96, 0.16, -0.05); ear.scale.x = side; head.add(ear);
    add(ear, gradient(leaf(0.95, 0.44, 0.34, 0.1), DEEP, "#8ff3f6", 1.3), painted);
    add(ear, leaf(0.66, 0.24, 0.22, 0.04), inner, 0.1, 0.05, 0.1);
    const small = add(ear, gradient(leaf(0.46, 0.17, -0.12, 0.06), "#59cfdb", "#b6fbf8"), painted, 0, -0.3, 0.05); small.rotation.z = -0.25;
    return ear;
  });
  const star = (() => {
    const shape = new Shape(); const long = 0.27, short = 0.07;
    for (let i = 0; i < 8; i++) { const a = (i * Math.PI) / 4, r = i % 2 ? short : long; if (i) shape.lineTo(Math.sin(a) * r, Math.cos(a) * r); else shape.moveTo(0, r); }
    shape.closePath();
    return add(head, new ExtrudeGeometry(shape, { depth: 0.04, bevelEnabled: true, bevelSize: 0.015, bevelThickness: 0.02, bevelSegments: 1 }).translate(0, 0, -0.02), light, 0, 1.38, 0);
  })();

  /* ---- eyes: smiling arcs, or open ones that look at something ---- */
  const arc = new TubeGeometry(new CatmullRomCurve3([-1, -0.72, 0, 0.72, 1].map((t) => new Vector3(t * 0.19, 0.17 * (1 - t * t) - 0.06, 0))), 20, 0.046, 10);
  const eyes = [-1, 1].map((side) => {
    const eye = new Group(); head.add(eye);
    const smile = add(eye, arc, light), open = add(eye, ball(0.115, 0.17, 0.035, 20), light);
    const glint = add(eye, ball(0.035, 0.045, 0.02, 10), new MeshBasicMaterial({ color: "#ffffff" }), 0.035, 0.065, 0.03);
    const cheek = add(eye, ball(0.085, 0.022, 0.012, 10), faint, side * 0.11, -0.25, 0);
    return { side, eye, smile, open, glint, cheek };
  });

  /* ---- body ---- */
  add(body, gradient(ball(0.66, 0.66, 0.6), LILAC, "#55538f"), painted, 0, -0.72, 0);
  add(body, ball(0.5, 0.5, 0.3), navy, 0, -0.72, 0.36);
  const mark = add(body, new PlaneGeometry(0.52, 0.52), sign, 0, -0.7, 0.672);
  const scarf = add(body, gradient(new TorusGeometry(0.64, 0.2, 14, 40).scale(1, 0.95, 0.85).rotateX(Math.PI / 2 - 0.1), DEEP, "#56c3d4", 1.4), painted, 0, -0.24, 0.05);
  const end = add(body, gradient(leaf(0.62, 0.26, -0.3, 0.08), DEEP, "#56c3d4"), painted, 0.36, -0.3, 0.55); end.rotation.set(0, 0.15, -0.5);
  const arms = [-1, 1].map((side) => {
    const arm = new Group(); arm.position.set(side * 0.6, -0.5, 0.12); body.add(arm);
    add(arm, gradient(ball(0.2, 0.36, 0.21, 24), "#a8f4f5", LILAC, 1.6), painted, 0, -0.27, 0);
    return arm;
  });
  const tail = createTail(); add(body, tail.geometry, painted, 0, -0.98, 0);

  /* ---- a ribbon of light around her ---- */
  const ribbon = new Group(); ribbon.position.y = -0.55; ribbon.rotation.set(0.62, 0, 0.3); ribbon.rotation.order = "ZXY"; root.add(ribbon);
  for (const [from, radius, width] of [[0, 1.5, 0.045], [Math.PI, 1.6, 0.035]] as const) {
    const points = Array.from({ length: 24 }, (_, i) => { const a = from + (i / 23) * 1.9; return new Vector3(Math.cos(a) * radius, Math.sin(a * 2) * 0.08, Math.sin(a) * radius); });
    const geometry = new TubeGeometry(new CatmullRomCurve3(points), 40, width, 6), at = geometry.attributes.position!, normal = geometry.attributes.normal!;
    // Thin at both ends.
    for (let i = 0; i < at.count; i++) { const t = Math.floor(i / 7) / 40, less = width * (1 - Math.sin(t * Math.PI)); at.setXYZ(i, at.getX(i) - normal.getX(i) * less, at.getY(i) - normal.getY(i) * less, at.getZ(i) - normal.getZ(i) * less); }
    add(ribbon, geometry, faint);
  }

  /* ---- movement ---- */
  const now = { x: 0, speed: 0, yaw: 0, pitch: 0, lookX: 0, lookY: 0, open: 0, lift: 0, droop: 0 };
  let time = 0, blinkAt = 2.5, playing = 0, play: "wave" | "joy" = "wave";
  const toward = (from: number, to: number, rate: number, dt: number) => from + (to - from) * (1 - Math.exp(-rate * dt));

  /** `still`: for people who asked for less movement. She takes the pose at once and doesn't float. */
  function update(goal: EireneGoal, dt: number, still = false) {
    time += still ? 0 : dt;
    const rate = (r: number) => (still ? 1e6 : r);
    const before = now.x;
    now.x = toward(now.x, goal.x, rate(goal.watching ? 5 : 1.4), dt);
    now.speed = toward(now.speed, still ? 0 : (now.x - before) / Math.max(dt, 0.001), 6, dt);
    const worried = goal.pose === "worried", reading = goal.pose === "reading";
    // The head turns towards what she looks at, and the eyes go a little further.
    const look = goal.look, dx = look ? look.x - now.x : 0, dy = look ? look.y - 0.6 : 0;
    now.yaw = toward(now.yaw, Math.max(-0.55, Math.min(0.55, look ? Math.atan2(dx, 3.2) : reading ? Math.sin(time * 1.3) * 0.3 : Math.sin(time * 0.5) * 0.12)), rate(5), dt);
    now.pitch = toward(now.pitch, Math.max(-0.3, Math.min(0.32, look ? -Math.atan2(dy, 3.2) : reading ? -0.22 : 0)), rate(5), dt);
    now.lookX = toward(now.lookX, Math.max(-1, Math.min(1, dx / 2.2)), rate(9), dt);
    now.lookY = toward(now.lookY, Math.max(-1, Math.min(1, dy / 2.2)), rate(9), dt);
    now.open = toward(now.open, goal.watching || reading || worried || goal.pose === "pointing" ? 1 : 0, rate(10), dt);
    now.lift = toward(now.lift, goal.pose === "pointing" ? 1 : 0, rate(4), dt);
    now.droop = toward(now.droop, worried ? 1 : 0, rate(4), dt);

    playing = Math.max(0, playing - dt);
    const p = playing ? 1 - playing / 1.5 : 0, hop = Math.sin(Math.min(1, p * 1.6) * Math.PI) * (playing ? 1 : 0);
    const turn = play === "joy" && playing ? (1 - Math.cos(Math.min(1, p * 1.35) * Math.PI)) * Math.PI : 0;

    root.position.set(now.x, Math.sin(time * 1.6) * 0.07 + hop * 0.16, 0);
    body.rotation.set(0.04, Math.max(-0.5, Math.min(0.5, now.speed * 0.16)) + turn, Math.max(-0.14, Math.min(0.14, -now.speed * 0.05)));
    head.rotation.set(now.pitch + now.droop * 0.08, now.yaw, Math.sin(time * 0.9) * 0.025 + now.droop * 0.09);
    tail.update(time, Math.max(-0.5, Math.min(0.5, now.speed * 0.12)));
    ears.forEach((ear, i) => { ear.rotation.z = (i ? 1 : -1) * (Math.sin(time * 2.3 + i) * 0.05 - now.droop * 0.42 + hop * 0.2); });
    arms.forEach((arm, i) => {
      const side = i ? 1 : -1, waving = i === 1 && playing && play === "wave" ? 1.65 + Math.sin(time * 15) * 0.35 : 0;
      const raise = play === "joy" && playing ? hop * 1.5 : waving * Math.min(1, hop * 2) || (i === 0 ? now.lift * 1.5 : 0);
      arm.rotation.set(-0.15 - now.droop * 0.5, 0, side * (0.55 + Math.sin(time * 1.6 + i) * 0.07 + raise - now.droop * 0.5));
    });
    star.rotation.y = reading ? time * 5 : Math.sin(time * 0.9) * 0.6; star.position.y = 1.38 + Math.sin(time * 2.2) * 0.04;
    ribbon.rotation.y = -time * (reading ? 2.4 : 0.55);
    (mark.material as MeshBasicMaterial).opacity = 0.82 + Math.sin(time * 2) * 0.18;
    scarf.rotation.y = now.yaw * 0.25;

    if (time > blinkAt) blinkAt = time + 2 + Math.random() * 3.5;
    const blink = blinkAt - time < 0.13 ? 0.12 : 1, happy = playing > 0 ? 1 : 1 - now.open;
    for (const { side, eye, smile, open, glint, cheek } of eyes) {
      const x = side * 0.35 + now.lookX * 0.13, y = 0.02 + now.lookY * 0.1;
      // On the surface of the glass, whatever they look at.
      eye.position.set(x, y - 0.06, FACE.at + FACE.z * Math.sqrt(Math.max(0, 1 - (x / FACE.x) ** 2 - (y / FACE.y) ** 2)) + 0.012);
      eye.rotation.set(-y * 0.6, x * 0.75, 0);
      smile.visible = happy > 0.5; open.visible = glint.visible = !smile.visible;
      open.scale.set(1 - now.droop * 0.08, blink * (1 - now.droop * 0.12), 1); open.rotation.z = side * now.droop * 0.3; glint.scale.setScalar(blink === 1 ? 1 : 0.01);
      cheek.visible = now.droop < 0.5;
    }
  }

  return {
    root, update,
    play(kind: "wave" | "joy") { play = kind; playing = 1.5; },
    dispose() { root.traverse((o) => { if (o instanceof Mesh) { o.geometry.dispose(); (o.material as MeshStandardMaterial).dispose(); } }); picture.dispose(); },
  };
}
