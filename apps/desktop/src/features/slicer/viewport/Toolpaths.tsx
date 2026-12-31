import { useThree } from "@react-three/fiber";
import { useEffect, useLayoutEffect, useMemo, useRef } from "react";
import {
  Color,
  DoubleSide,
  Float32BufferAttribute,
  InstancedBufferGeometry,
  InstancedInterleavedBuffer,
  InterleavedBufferAttribute,
  Mesh,
  ShaderMaterial,
  Vector2,
  Vector3,
} from "three";
import { isGradient, layerSeconds, RAMP, RAMP_STEP, rampSource, valueRange, type ColorBy, type GradientMode } from "../colorModes";
import { FEATURES, type PreviewPaths } from "../types";
import { BEAD, lightMoves, moveEnd, OPEN_LAYERS, type LightMoves } from "./beads";
import { FEATURE_COLORS } from "./colors";

interface Props {
  paths: PreviewPaths;
  /** Highest layer shown, from 0. */
  upTo: number;
  /** Moves drawn in the top layer, or null for the whole layer. */
  moves: number | null;
  colorBy: ColorBy;
  /** Line types ("f3") and slots ("t1") left out of the drawing. */
  hidden: ReadonlySet<string>;
  slotColors: string[];
  nozzleColor: string;
  /** True while the user orbits or zooms. */
  interacting?: boolean;
}

/** Prints with fewer moves are always drawn whole. */
export const LIGHT_ABOVE = 350_000;
/** How long after the last movement everything is drawn again. */
export const STILL_AFTER_MS = 160;
const MAX_PALETTE = 16;
const OUTER_WALL = FEATURES.indexOf("outerWall");
const OVERHANG_WALL = FEATURES.indexOf("overhangWall");

/**
 * Two faces of a diamond prism. Seen from outside, a bead never shows more
 * than two of its four sides, so the vertex shader places these on the ones
 * that face the camera. x = 0/1 along the move, y = which face, z = which
 * corner of that face.
 */
function beadGeometry(beads: InstancedInterleavedBuffer): InstancedBufferGeometry {
  const pos: number[] = [];
  const idx: number[] = [];
  for (const face of [0, 1]) {
    const v = pos.length / 3;
    pos.push(0, face, 0, 1, face, 0, 0, face, 1, 1, face, 1);
    idx.push(v, v + 2, v + 1, v + 2, v + 3, v + 1);
  }
  const g = new InstancedBufferGeometry();
  g.setAttribute("position", new Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  g.setAttribute("aLine", new InterleavedBufferAttribute(beads, 4, 0));
  g.setAttribute("aShape", new InterleavedBufferAttribute(beads, 4, 4));
  g.instanceCount = 0;
  return g;
}

/** Makes `geometry` draw the moves from `first` to `end` (WebGL has no "first instance"). */
function drawRange(geometry: InstancedBufferGeometry, first: number, end: number) {
  geometry.instanceCount = Math.max(0, end - first);
  const line = geometry.getAttribute("aLine") as InterleavedBufferAttribute;
  if (line.offset === first * BEAD) return;
  geometry.setAttribute("aLine", new InterleavedBufferAttribute(line.data, 4, first * BEAD));
  geometry.setAttribute("aShape", new InterleavedBufferAttribute(line.data, 4, first * BEAD + 4));
  const value = geometry.getAttribute("aValue") as InterleavedBufferAttribute | undefined;
  if (value) geometry.setAttribute("aValue", new InterleavedBufferAttribute(value.data, 1, first));
}

/** Writes the ramp values of the moves, reusing the buffer already on the card. */
function setValues(geometry: InstancedBufferGeometry, count: number, fill: (into: Uint16Array) => void) {
  const old = geometry.getAttribute("aValue") as InterleavedBufferAttribute | undefined;
  const buffer = (old?.data as InstancedInterleavedBuffer | undefined) ?? new InstancedInterleavedBuffer(new Uint16Array(count), 1);
  fill(buffer.array as Uint16Array);
  buffer.needsUpdate = true;
  if (!old) {
    const first = (geometry.getAttribute("aLine") as InterleavedBufferAttribute).offset / BEAD;
    geometry.setAttribute("aValue", new InterleavedBufferAttribute(buffer, 1, first));
  }
}

const FRAGMENT_SHADER = /* glsl */ `
  varying vec3 vColor;
  varying vec3 vNormal;
  const vec3 L = vec3(-0.3495, 0.5493, 0.7590);
  const vec3 H = vec3(-0.1864, 0.2929, 0.9378);
  void main() {
    vec3 n = normalize(vNormal);
    float diff = max(dot(n, L), 0.0);
    float ndh = max(dot(n, H), 0.0);
    float s2 = ndh * ndh;
    float s4 = s2 * s2;
    float s8 = s4 * s4;
    float spec = s8 * s8;
    gl_FragColor = vec4(vColor * (0.42 + 0.68 * diff) + vec3(0.1) * spec, 1.0);
  }
`;

function createBeadMaterial(withGradient: boolean): ShaderMaterial {
  const featureColors = Array.from({ length: MAX_PALETTE }, (_, i) => {
    const f = FEATURES[i] ?? FEATURES[15]!;
    return new Color(FEATURE_COLORS[f]).convertLinearToSRGB();
  });
  const slotColors = Array.from({ length: MAX_PALETTE }, () => featureColors[15]!.clone());
  const ramp = RAMP.map(([r, g, b]) => new Color().setRGB(r, g, b));
  return new ShaderMaterial({
    // The vertex shader already picks the faces turned to the camera.
    side: DoubleSide,
    uniforms: {
      uOrigin: { value: new Vector3() },
      uStep: { value: new Vector3(1, 1, 1) },
      uFeatureVis: { value: new Float32Array(MAX_PALETTE).fill(1) },
      uToolVis: { value: new Float32Array(MAX_PALETTE).fill(1) },
      uFeatureColors: { value: featureColors },
      uSlotColors: { value: slotColors },
      uBySlot: { value: false },
      uRamp: { value: ramp },
      uRange: { value: new Vector2(0, 1) },
    },
    vertexShader: /* glsl */ `
      uniform vec3 uOrigin;
      uniform vec3 uStep;
      uniform float uFeatureVis[16];
      uniform float uToolVis[16];
      uniform vec3 uFeatureColors[16];
      uniform vec3 uSlotColors[16];
      uniform bool uBySlot;
      attribute vec4 aLine;
      attribute vec4 aShape;
      ${
        withGradient
          ? `
      uniform vec3 uRamp[${RAMP.length}];
      uniform vec2 uRange;
      attribute float aValue;
      vec3 rampColor() {
        float t = uRange.y > uRange.x ? clamp((aValue - uRange.x) / (uRange.y - uRange.x), 0.0, 1.0) : 0.5;
        float x = t * ${RAMP.length - 1}.0;
        int i = min(int(x), ${RAMP.length - 2});
        vec3 c = mix(uRamp[i], uRamp[i + 1], x - float(i));
        return mix(1.055 * pow(c, vec3(0.41666)) - 0.055, 12.92 * c, vec3(lessThan(c, vec3(0.0031308))));
      }`
          : ""
      }
      varying vec3 vColor;
      varying vec3 vNormal;
      void main() {
        int kind = int(aShape.w + 0.5);
        int fi = min(kind & 255, 15);
        int ti = min(kind >> 8, 15);
        gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
        if (uFeatureVis[fi] < 0.5 || uToolVis[ti] < 0.5) return;

        vec3 start = uOrigin + vec3(aLine.xy, aShape.x) * uStep;
        vec2 d2 = (aLine.zw - aLine.xy) * uStep.xy;
        float len = length(d2);
        vec2 dir = len > 1e-5 ? d2 / len : vec2(1.0, 0.0);
        vec3 D = vec3(dir, 0.0);
        vec3 P = vec3(-dir.y, dir.x, 0.0);
        float hw = aShape.y * 0.0005;
        // Outer walls are drawn a little taller, so the inside does not show through between the layers.
        float hh = aShape.z * (fi == ${OUTER_WALL} || fi == ${OVERHANG_WALL} ? 0.00065 : 0.0005);

        // The camera seen from the bead, across it and up (the paths sit unmoved in the scene).
        vec3 eye = cameraPosition - start;
        vec2 e = vec2(dot(eye, P), eye.z);
        vec2 s = vec2(e.x < 0.0 ? -1.0 : 1.0, e.y < 0.0 ? -1.0 : 1.0);
        if (position.y > 0.5) {
          vec2 reach = abs(e) * vec2(hh, hw);
          // The second face is the neighbour on the camera's side, when it can be seen at all.
          if (abs(reach.x - reach.y) <= hw * hh) return;
          if (reach.y > reach.x) s.x = -s.x;
          else s.y = -s.y;
        }
        vec2 corner = position.z < 0.5 ? vec2(s.x * hw, 0.0) : vec2(0.0, s.y * hh);
        vec3 p = start + D * (position.x * len + (position.x * 2.0 - 1.0) * hw) + P * corner.x;
        p.z += corner.y;
        vNormal = normalMatrix * normalize(P * s.x * hh + vec3(0.0, 0.0, s.y * hw));
        vColor = ${withGradient ? "rampColor()" : "uBySlot ? uSlotColors[ti] : uFeatureColors[fi]"};
        gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
      }
    `,
    fragmentShader: FRAGMENT_SHADER,
  });
}

/** The least that makes the graphics card compile the lines of the preview. */
export function warmToolpath(): Mesh {
  const mesh = new Mesh(beadGeometry(new InstancedInterleavedBuffer(new Uint16Array(BEAD), BEAD)), createBeadMaterial(false));
  mesh.geometry.instanceCount = 1;
  mesh.frustumCulled = false;
  return mesh;
}

function applyUniforms(mat: ShaderMaterial, hidden: ReadonlySet<string>, colorBy: ColorBy, slotColors: string[]) {
  const fVis = mat.uniforms.uFeatureVis!.value as Float32Array;
  const tVis = mat.uniforms.uToolVis!.value as Float32Array;
  for (let i = 0; i < MAX_PALETTE; i++) {
    fVis[i] = hidden.has(`f${i}`) ? 0 : 1;
    tVis[i] = hidden.has(`t${i}`) ? 0 : 1;
  }
  const uSlots = mat.uniforms.uSlotColors!.value as Color[];
  const fallback = (mat.uniforms.uFeatureColors!.value as Color[])[15]!;
  for (let i = 0; i < MAX_PALETTE; i++) {
    const hex = slotColors[i] ?? slotColors[0];
    if (hex) uSlots[i]!.set(hex).convertLinearToSRGB();
    else uSlots[i]!.copy(fallback);
  }
  mat.uniforms.uBySlot!.value = colorBy === "filament";
}

/** One 16-bit number per move for a ramp mode, with the values at the ends of the ramp. */
function rampValues(mode: GradientMode, paths: PreviewPaths): { fill: (into: Uint16Array) => void; range: [number, number] } {
  const [lo, hi] = valueRange(mode, paths.layers);
  if (mode === "layerTime") {
    const scale = hi > lo ? 65535 / (hi - lo) : 0;
    return {
      range: [0, scale > 0 ? 65535 : 0],
      fill: (into) => {
        for (const l of paths.layers) into.fill(Math.round((layerSeconds(l) - lo) * scale), l.start, l.start + l.features.length);
      },
    };
  }
  return {
    range: [lo / RAMP_STEP[mode], hi / RAMP_STEP[mode]],
    fill: (into) => {
      for (const l of paths.layers) {
        const [values, offset, stride] = rampSource(mode, l);
        if (stride === 1) into.set(values, l.start);
        else for (let i = 0, at = offset; at < values.length; i++, at += stride) into[l.start + i] = values[at]!;
      }
    },
  };
}

interface Light extends LightMoves {
  paths: PreviewPaths;
  geometry: InstancedBufferGeometry;
  hidden: ReadonlySet<string>;
}

/**
 * All the lines of the print, straight from the buffer Rust packed.
 *
 * Big prints have a second, light set without the lines buried inside the
 * part. While the camera or the slider moves, that set draws everything but
 * the last layers, which stay whole; it looks the same and costs less than half.
 */
export function Toolpaths({ paths, upTo, moves, colorBy, hidden, slotColors, nozzleColor, interacting = false }: Props) {
  const gradient = isGradient(colorBy);
  const material = useMemo(() => createBeadMaterial(gradient), [gradient]);
  useEffect(() => () => material.dispose(), [material]);

  const full = useMemo(() => beadGeometry(new InstancedInterleavedBuffer(paths.beads, BEAD)), [paths]);
  useEffect(() => () => full.dispose(), [full]);

  const invalidate = useThree((s) => s.invalidate);
  const fullMesh = useRef<Mesh>(null);
  const lightMesh = useRef<Mesh>(null);
  const light = useRef<Light | null>(null);

  const values = useMemo(() => (isGradient(colorBy) ? rampValues(colorBy, paths) : null), [colorBy, paths]);

  useLayoutEffect(() => {
    applyUniforms(material, hidden, colorBy, slotColors);
    (material.uniforms.uOrigin!.value as Vector3).fromArray(paths.origin);
    (material.uniforms.uStep!.value as Vector3).fromArray(paths.step);
    if (values) (material.uniforms.uRange!.value as Vector2).fromArray(values.range);
    invalidate();
  }, [material, hidden, colorBy, slotColors, paths, values, invalidate]);

  const top = Math.min(upTo, paths.layers.length - 1);
  const layer = paths.layers[top];
  const inLayer = layer?.features.length ?? 0;
  const shown = moves === null ? inLayer : Math.min(Math.max(moves, 0) + 1, inLayer);
  const until = (layer?.start ?? 0) + shown;

  // The buffers are changed in place, outside React: this runs on every step of the slider.
  const latest = useRef({ paths, hidden, values, top, until });
  useLayoutEffect(() => {
    latest.current = { paths, hidden, values, top, until };
  });

  const scene = useMemo(() => {
    const fillLight = (l: Light, all: Uint16Array) =>
      setValues(l.geometry, l.source.length, (into) => {
        for (let i = 0; i < into.length; i++) into[i] = all[l.source[i]!]!;
      });
    const allValues = () => (full.getAttribute("aValue") as InterleavedBufferAttribute | undefined)?.data.array as Uint16Array | undefined;
    const drop = () => {
      light.current?.geometry.dispose();
      light.current = null;
    };
    /** The light set for the lines now visible; null when the print is small. */
    const ready = (): Light | null => {
      const now = latest.current;
      if (now.paths.total <= LIGHT_ABOVE) return null;
      if (light.current?.hidden === now.hidden && light.current.paths === now.paths) return light.current;
      drop();
      const kept = lightMoves(now.paths, now.hidden);
      const made: Light = { ...kept, geometry: beadGeometry(new InstancedInterleavedBuffer(kept.beads, BEAD)), hidden: now.hidden, paths: now.paths };
      const all = now.values && allValues();
      if (all) fillLight(made, all);
      light.current = made;
      return made;
    };
    const draw = (moving: boolean) => {
      const { paths: p, top: at, until: end } = latest.current;
      const set = moving ? ready() : null;
      const whole = set ? Math.max(0, at - OPEN_LAYERS) : 0;
      const first = whole > 0 ? p.layers[whole]!.start : 0;
      drawRange(full, first, end);
      if (lightMesh.current) {
        lightMesh.current.visible = set !== null && whole > 0;
        if (set) {
          lightMesh.current.geometry = set.geometry;
          drawRange(set.geometry, 0, whole > 0 ? set.ends[whole - 1]! : 0);
        }
      }
      invalidate();
    };
    return { draw, drop, ready, fillLight, allValues };
  }, [full, invalidate]);
  useEffect(() => scene.drop, [scene]);

  useLayoutEffect(() => {
    if (!values) return;
    setValues(full, paths.total, values.fill);
    const all = scene.allValues();
    if (light.current && all) scene.fillLight(light.current, all);
    invalidate();
  }, [values, full, paths, scene, invalidate]);

  // Any movement draws the light set; the whole print comes back once it stops.
  const drawnUntil = useRef(until);
  useLayoutEffect(() => {
    const scrubbing = drawnUntil.current !== until;
    drawnUntil.current = until;
    scene.draw(interacting || scrubbing);
    if (interacting || !scrubbing) return;
    const timer = window.setTimeout(() => scene.draw(false), STILL_AFTER_MS);
    return () => window.clearTimeout(timer);
  }, [scene, interacting, until]);

  // Prepare the light set while nothing happens, so the first turn of the camera does not wait for it.
  useEffect(() => {
    const timer = window.setTimeout(() => void scene.ready(), 400);
    return () => window.clearTimeout(timer);
  }, [scene, hidden]);

  const tip = layer && moves !== null && shown > 0 ? moveEnd(paths, until - 1) : null;

  return (
    <>
      <mesh ref={fullMesh} geometry={full} material={material} frustumCulled={false} raycast={() => null} />
      <mesh ref={lightMesh} visible={false} material={material} frustumCulled={false} raycast={() => null} />
      {tip && layer && (
        <mesh position={[tip[0], tip[1], layer.z + 3.6]} rotation={[-Math.PI / 2, 0, 0]}>
          <coneGeometry args={[3, 7, 24]} />
          <meshStandardMaterial color={nozzleColor} emissive={nozzleColor} emissiveIntensity={0.35} />
        </mesh>
      )}
    </>
  );
}
