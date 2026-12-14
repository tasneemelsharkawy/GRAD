/**
 * The lotus is generated in code: no model or texture files to download.
 * All petals of a set share one geometry and are drawn in a single instanced call.
 */
import {
  AdditiveBlending,
  BufferAttribute,
  BufferGeometry,
  Color,
  DoubleSide,
  InstancedBufferAttribute,
  InstancedBufferGeometry,
  Mesh,
  PlaneGeometry,
  Points,
  ShaderMaterial,
  SphereGeometry,
  Vector2,
} from "three";

// Colours sampled from the lotus artwork in the design.
const PEACH = "#ffdccb";
const PINK = "#f4a6e4";
const LILAC = "#c2a6fd";
const BLUE = "#8ea0ff";
const MIST = "#e2d6ff";
const GOLD = "#ffd39a"; // the warm centre of the bloom

const random = (seed: number) => {
  const x = Math.sin(seed * 91.7 + 13.1) * 43758.5453;
  return x - Math.floor(x);
};

/**
 * A flower petal of unit length, rooted at the origin and pointing up +Y.
 * Boat-shaped: narrow at the base, widest about two thirds of the way out, then a rounded tip.
 * Cupped across its width, so it is not a flat paper triangle. The cup faces -Z. The shader bends the tip (see createFlower).
 */
function flowerPetalShape(across: number, along: number) {
  const geometry = new PlaneGeometry(1, 1, across, along);
  const position = geometry.attributes.position as BufferAttribute;
  const uv = geometry.attributes.uv as BufferAttribute;
  for (let i = 0; i < position.count; i++) {
    const u = uv.getX(i) * 2 - 1; // -1 … 1 across the petal
    const v = uv.getY(i); // 0 base … 1 tip
    // Half-width: a narrow base, widest about two thirds of the way out, then a rounded tip.
    const half = v < 0.65
      ? 0.5 * (0.12 + 0.88 * Math.pow(Math.sin((v / 0.65) * (Math.PI / 2)), 0.8))
      : 0.5 * Math.pow(Math.max(1 - Math.pow((v - 0.65) / 0.35, 2.2), 0), 0.5);
    // The edges curve away from the centre line, so the petal is cupped rather than flat.
    const cup = -0.55 * u * u * half;
    // A gentle arch along the length.
    const arch = -0.1 * Math.sin(Math.PI * v);
    position.setXYZ(i, u * half, v, cup + arch);
  }
  geometry.computeVertexNormals();
  return geometry;
}

function instanced(shape: BufferGeometry, count: number, attributes: Record<string, [Float32Array, number]>) {
  const geometry = new InstancedBufferGeometry();
  geometry.index = shape.index;
  for (const name of ["position", "normal", "uv"]) geometry.setAttribute(name, shape.attributes[name]);
  for (const [name, [data, size]] of Object.entries(attributes)) geometry.setAttribute(name, new InstancedBufferAttribute(data, size));
  geometry.instanceCount = count;
  return geometry;
}

const petalFragment = /* glsl */ `
  uniform float uGlow;
  varying vec2 vUv;
  varying vec3 vNormal;
  varying vec3 vView;
  varying vec3 vColorA;
  varying vec3 vColorB;
  void main() {
    vec3 n = normalize(vNormal);
    vec3 view = normalize(vView);
    if (!gl_FrontFacing) n = -n;
    float side = abs(vUv.x * 2.0 - 1.0);
    vec3 color = mix(vColorA, vColorB, smoothstep(0.1, 0.95, vUv.y));
    color *= 0.96 + 0.12 * max(dot(n, normalize(vec3(-0.3, 0.8, 0.6))), 0.0);
    // Pale glassy rim and a soft centre vein, like the artwork.
    float rim = max(smoothstep(0.7, 1.0, side), smoothstep(0.93, 1.0, vUv.y)) * smoothstep(0.02, 0.3, vUv.y);
    float fresnel = pow(1.0 - abs(dot(n, view)), 2.5);
    color = mix(color, vec3(1.0, 0.93, 1.0), clamp(rim * 0.8 + fresnel * 0.36, 0.0, 0.8));
    color += vec3(0.08, 0.04, 0.1) * (1.0 - smoothstep(0.0, 0.18, side)) * vUv.y;
    color += uGlow * vec3(0.16, 0.11, 0.2);
    gl_FragColor = vec4(color, 1.0);
  }
`;

const rotations = /* glsl */ `
  vec3 rotX(vec3 p, float a) { float c = cos(a), s = sin(a); return vec3(p.x, c * p.y - s * p.z, s * p.y + c * p.z); }
  vec3 rotY(vec3 p, float a) { float c = cos(a), s = sin(a); return vec3(c * p.x + s * p.z, p.y, -s * p.x + c * p.z); }
  vec3 rotZ(vec3 p, float a) { float c = cos(a), s = sin(a); return vec3(c * p.x - s * p.y, s * p.x + c * p.y, p.z); }
`;

/**
 * The flower: four rings of petals (outer, middle, inner, core), opening with uBloom from a closed bud.
 * Each ring's petals root on a circle around the stem (not at one point), so the base reads as a cup of petals rather than a cone.
 */
export function createFlower([across, along]: [number, number]) {
  //         count, open angle, length, width, height, curl, base colour, tip colour, root radius
  // Open angles are radians from upright. Curl bends the tip: outer petals recurve outwards, inner petals curl in around the centre.
  const rings = [
    [9, 1.3, 1.3, 0.8, -0.26, 0.1, BLUE, MIST, 0.46], // outer: broad, spread out and gracefully outwards
    [8, 0.82, 1.22, 0.7, -0.02, 0.08, LILAC, PINK, 0.26], // middle: fuller, a little more upright
    [7, 0.48, 1.02, 0.64, 0.18, -0.1, PINK, PEACH, 0.14], // inner: rises towards the centre, curled around the glow
    [5, 0.18, 0.74, 0.56, 0.28, -0.2, GOLD, PEACH, 0.05], // core: a tight golden cup
  ] as const;
  const count = rings.reduce((sum, ring) => sum + ring[0], 0);
  const place = new Float32Array(count * 4); // azimuth, open angle, length, width
  const extra = new Float32Array(count * 3); // height, phase, curl
  const root = new Float32Array(count); // radius of the ring the petal grows from
  const colorA = new Float32Array(count * 3);
  const colorB = new Float32Array(count * 3);

  let i = 0;
  rings.forEach(([petals, open, length, width, height, curl, base, tip, rootRadius], ring) => {
    for (let p = 0; p < petals; p++, i++) {
      // Small, stable per-petal variation keeps the symmetry natural rather than mechanical.
      const jitter = (k: number) => random(i * 13 + k) * 2 - 1;
      place.set(
        [
          (p / petals) * Math.PI * 2 + ring * 0.37 + jitter(1) * 0.06,
          open + jitter(2) * 0.05,
          length * (1 + jitter(3) * 0.035),
          width * (1 + jitter(4) * 0.04),
        ],
        i * 4,
      );
      extra.set([height + jitter(5) * 0.02, random(i) * Math.PI * 2, curl + jitter(6) * 0.03], i * 3);
      root[i] = rootRadius * (1 + jitter(7) * 0.06);
      new Color(base).toArray(colorA, i * 3);
      new Color(tip).toArray(colorB, i * 3);
    }
  });

  // Warm light from the centre, strongest at the base of each petal.
  const flowerFragment = petalFragment
    .replace("uniform float uGlow;", "uniform float uGlow;\n  uniform float uCore;")
    .replace(
      "    gl_FragColor = vec4(color, 1.0);",
      "    color += vec3(1.0, 0.72, 0.42) * pow(1.0 - vUv.y, 2.5) * uCore;\n    gl_FragColor = vec4(color, 1.0);",
    );

  const material = new ShaderMaterial({
    side: DoubleSide,
    uniforms: { uTime: { value: 0 }, uBloom: { value: 0 }, uGlow: { value: 0 }, uCore: { value: 0.28 } },
    vertexShader: /* glsl */ `
      uniform float uTime;
      uniform float uBloom;
      attribute vec4 aPlace;
      attribute vec3 aExtra;
      attribute float aRoot;
      attribute vec3 aColorA;
      attribute vec3 aColorB;
      varying vec2 vUv;
      varying vec3 vNormal;
      varying vec3 vView;
      varying vec3 vColorA;
      varying vec3 vColorB;
      ${rotations}
      void main() {
        float bloom = clamp(uBloom, 0.0, 1.0);
        // Bud: petals lean close and are a little shorter and narrower. They open and lengthen with the bloom.
        float open = mix(0.03 + aPlace.y * 0.14, aPlace.y, bloom) + sin(uTime * 0.7 + aExtra.y) * 0.02;
        float len = aPlace.z;
        float width = aPlace.w * mix(0.55, 1.0, bloom);
        // In the bud the petals gather closer to the stem; they spread out to their ring as it opens.
        float root = aRoot * mix(0.45, 1.0, bloom);
        float v = position.y; // 0 at the base, 1 at the tip
        // Curl along the length: positive bends the tip outwards, negative inwards.
        vec3 q = vec3(position.x * width * len, v * len, position.z * len + aExtra.z * v * v * len);
        // Normal of the curled surface. The slope along the length is 2 * curl * v.
        float facing = normal.z >= 0.0 ? 1.0 : -1.0;
        vec3 bentNormal = normalize(vec3(normal.x, normal.y - facing * 2.0 * aExtra.z * v, normal.z));
        vec3 p = rotY(rotX(q + vec3(0.0, 0.0, 0.1), open), aPlace.x);
        // Root the petal on its ring, along the same outward direction it leans.
        p += rotY(vec3(0.0, 0.0, root), aPlace.x);
        p.y += aExtra.x - 0.35;
        vec3 n = rotY(rotX(bentNormal, open), aPlace.x);
        vec4 mv = modelViewMatrix * vec4(p, 1.0);
        vUv = uv;
        vNormal = normalMatrix * n;
        vView = -mv.xyz;
        vColorA = aColorA;
        vColorB = aColorB;
        gl_Position = projectionMatrix * mv;
      }
    `,
    fragmentShader: flowerFragment,
  });

  const geometry = instanced(flowerPetalShape(across, along), count, {
    aPlace: [place, 4],
    aExtra: [extra, 3],
    aRoot: [root, 1],
    aColorA: [colorA, 3],
    aColorB: [colorB, 3],
  });
  const mesh = new Mesh(geometry, material);
  mesh.frustumCulled = false; // positions are computed in the shader
  return mesh;
}

/**
 * Loose petals drifting across the whole screen, some near the flower and some near the edges, at different depths.
 * Positions are fractions of the screen, so each petal wraps just outside an edge: it drifts in from one side and leaves the other, and never pops on screen.
 * Each petal has its own heading, speed, sway and tumble, so their movement never synchronises.
 */
export function createFloatingPetals(count: number) {
  const place = new Float32Array(count * 4); // screen x, screen y (-1…1), depth z, size
  const drift = new Float32Array(count * 4); // drift x, drift y (screen units a second), spin speed, phase
  const tumble = new Float32Array(count * 3); // roll, amount of tumble, tumble phase
  const colorA = new Float32Array(count * 3);
  const colorB = new Float32Array(count * 3);

  for (let i = 0; i < count; i++) {
    // Depth: far petals are smaller, dimmer and drift behind the flower; near ones pass in front.
    const depth = -2.4 + random(i + 3) * 3.4;
    place.set([random(i + 20) * 2.6 - 1.3, random(i + 40) * 2.6 - 1.3, depth, 0.2 + random(i + 5) * 0.22], i * 4);
    // Speed: a slow crossing of the screen, roughly one to two minutes.
    const heading = random(i + 60) * Math.PI * 2;
    const speed = 0.012 + random(i + 70) * 0.018;
    drift.set(
      [Math.cos(heading) * speed, Math.sin(heading) * speed * 0.6, (random(i + 80) - 0.5) * 0.3, random(i + 90) * Math.PI * 2],
      i * 4,
    );
    tumble.set([random(i + 10) * Math.PI * 2, 0.25 + random(i + 11) * 0.5, random(i + 12) * Math.PI * 2], i * 3);
    new Color(i % 3 ? PINK : LILAC).toArray(colorA, i * 3);
    new Color(i % 4 === 1 ? MIST : PEACH).toArray(colorB, i * 3);
  }

  const floatingFragment = petalFragment
    .replace("uniform float uGlow;", "uniform float uGlow;\n  varying float vAlpha;")
    .replace("gl_FragColor = vec4(color, 1.0);", "gl_FragColor = vec4(color, vAlpha);");

  const material = new ShaderMaterial({
    side: DoubleSide,
    transparent: true,
    depthWrite: false,
    uniforms: {
      uTime: { value: 0 },
      uGlow: { value: 0 },
      uHalf: { value: new Vector2(1, 1) }, // half the screen in world units, at the flower's depth
      uCamZ: { value: 10 },
      uPointer: { value: new Vector2(99, 99) }, // cursor in screen units; far away when idle
    },
    vertexShader: /* glsl */ `
      uniform float uTime;
      uniform vec2 uHalf;
      uniform float uCamZ;
      uniform vec2 uPointer;
      attribute vec4 aPlace;
      attribute vec4 aDrift;
      attribute vec3 aTumble;
      attribute vec3 aColorA;
      attribute vec3 aColorB;
      varying vec2 vUv;
      varying vec3 vNormal;
      varying vec3 vView;
      varying vec3 vColorA;
      varying vec3 vColorB;
      varying float vAlpha;
      ${rotations}
      void main() {
        float t = uTime;
        // Drift across the screen. Wrapping sits outside the edges, so petals enter and leave unseen.
        vec2 s = aPlace.xy + aDrift.xy * t;
        s = mod(s + 1.35, 2.7) - 1.35;
        // A gentle sway on a rhythm of its own.
        s += vec2(sin(t * 0.31 + aDrift.w), cos(t * 0.23 + aDrift.w * 1.7)) * 0.02;
        // Petals lean away from the cursor.
        vec2 away = s - uPointer;
        s += normalize(away + 0.0001) * 0.1 * exp(-dot(away, away) * 8.0);
        // Screen units to world units at this petal's depth, so it stays where it is on screen.
        float depthScale = (uCamZ - aPlace.z) / uCamZ;
        vec3 centre = vec3(s * uHalf * depthScale, aPlace.z);
        float size = aPlace.w;
        vec3 p = (position - vec3(0.0, 0.5, 0.0)) * vec3(size * 0.68, size, size);
        float sway = sin(t * 0.4 + aDrift.w) * aTumble.y;
        float roll = aTumble.x + t * aDrift.z;
        p = rotZ(rotX(p, sway), roll);
        vec3 nrm = rotZ(rotX(normal, sway), roll);
        vec4 mv = modelViewMatrix * vec4(p + centre, 1.0);
        vUv = uv;
        vNormal = normalMatrix * nrm;
        vView = -mv.xyz;
        vColorA = aColorA;
        vColorB = aColorB;
        // Far petals are fainter, so they sit behind the flower and text.
        vAlpha = mix(0.3, 0.7, clamp((aPlace.z + 2.4) / 3.4, 0.0, 1.0));
        gl_Position = projectionMatrix * mv;
      }
    `,
    fragmentShader: floatingFragment,
  });

  const geometry = instanced(flowerPetalShape(6, 10), count, {
    aPlace: [place, 4],
    aDrift: [drift, 4],
    aTumble: [tumble, 3],
    aColorA: [colorA, 3],
    aColorB: [colorB, 3],
  });
  const mesh = new Mesh(geometry, material);
  mesh.frustumCulled = false;
  return mesh;
}

/**
 * A soft receptacle under the petals. It closes the underside of the bloom, so from below it reads as a shaped base rather than an open gap.
 * It sits inside the outer ring, so from above it is hidden by the petals.
 */
export function createReceptacle() {
  const geometry = new SphereGeometry(0.36, 32, 12, 0, Math.PI * 2, Math.PI / 2, Math.PI / 2); // the lower half of a sphere
  geometry.scale(1, 0.4, 1);
  const material = new ShaderMaterial({
    side: DoubleSide,
    vertexShader: /* glsl */ `
      varying vec3 vNormal;
      varying float vY;
      void main() {
        vNormal = normalMatrix * normal;
        vY = position.y;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      varying vec3 vNormal;
      varying float vY;
      void main() {
        vec3 n = normalize(vNormal);
        // Lilac at the rim, warming towards pink in the shadow beneath the bloom.
        vec3 color = mix(vec3(0.76, 0.65, 0.99), vec3(0.96, 0.65, 0.89), smoothstep(-0.05, -0.45, vY));
        color = mix(color, vec3(1.0, 0.86, 0.96), 0.3); // brighter where it shows through the gap under the bloom
        color *= 0.9 + 0.1 * max(dot(n, normalize(vec3(-0.3, 0.8, 0.6))), 0.0);
        gl_FragColor = vec4(color, 1.0);
      }
    `,
  });
  const mesh = new Mesh(geometry, material);
  mesh.position.y = -0.44;
  return mesh;
}

/** Soft points of light: one draw call, used for atmosphere and depth. */
export function createSparkles(count: number) {
  const positions = new Float32Array(count * 3);
  const seeds = new Float32Array(count);
  for (let i = 0; i < count; i++) {
    positions.set([(random(i) - 0.5) * 16, (random(i + 300) - 0.5) * 9, (random(i + 600) - 0.7) * 5], i * 3);
    seeds[i] = random(i + 900);
  }
  const geometry = new BufferGeometry();
  geometry.setAttribute("position", new BufferAttribute(positions, 3));
  geometry.setAttribute("aSeed", new BufferAttribute(seeds, 1));
  const material = new ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: AdditiveBlending,
    uniforms: { uTime: { value: 0 }, uDpr: { value: 1 } },
    vertexShader: /* glsl */ `
      uniform float uTime;
      uniform float uDpr;
      attribute float aSeed;
      varying float vAlpha;
      void main() {
        vec3 p = position;
        p.y += sin(uTime * 0.18 + aSeed * 6.28) * 0.3;
        p.x += cos(uTime * 0.12 + aSeed * 6.28) * 0.2;
        vec4 mv = modelViewMatrix * vec4(p, 1.0);
        gl_PointSize = (3.0 + aSeed * aSeed * 11.0) * uDpr * (10.0 / -mv.z);
        vAlpha = 0.3 + 0.45 * (0.5 + 0.5 * sin(uTime * (0.6 + aSeed) + aSeed * 40.0));
        gl_Position = projectionMatrix * mv;
      }
    `,
    fragmentShader: /* glsl */ `
      varying float vAlpha;
      void main() {
        float d = length(gl_PointCoord - 0.5) * 2.0;
        float light = smoothstep(1.0, 0.0, d);
        gl_FragColor = vec4(vec3(0.82, 0.7, 1.0), (pow(light, 3.0) + 0.6 * smoothstep(0.35, 0.1, d)) * vAlpha);
      }
    `,
  });
  const points = new Points(geometry, material);
  points.frustumCulled = false;
  return points;
}

/** A single blended quad behind the flower stands in for bloom post-processing. */
export function createHalo() {
  const material = new ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: AdditiveBlending,
    uniforms: { uStrength: { value: 0.34 } },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uStrength;
      varying vec2 vUv;
      void main() {
        float d = length(vUv - 0.5) * 2.0;
        gl_FragColor = vec4(0.66, 0.45, 1.0, pow(max(1.0 - d, 0.0), 2.0) * uStrength);
      }
    `,
  });
  const mesh = new Mesh(new PlaneGeometry(6.4, 4.8), material);
  mesh.position.z = -1.8;
  mesh.renderOrder = -1;
  return mesh;
}
