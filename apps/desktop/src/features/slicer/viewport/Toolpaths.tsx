import { useThree } from "@react-three/fiber";
import { useEffect, useLayoutEffect, useMemo, useRef } from "react";
import {
  Color,
  Float32BufferAttribute,
  FrontSide,
  InstancedBufferAttribute,
  InstancedBufferGeometry,
  type Mesh,
  ShaderMaterial,
} from "three";
import { isGradient, layerSeconds, rampColor, valueOf, valueRange, type ColorBy } from "../colorModes";
import { FEATURES, type LayerPaths } from "../types";
import { FEATURE_COLORS } from "./colors";

interface Props {
  layers: LayerPaths[];
  /** Highest layer shown, from 0. */
  upTo: number;
  /** Moves drawn in the top layer, or null for the whole layer. */
  moves: number | null;
  colorBy: ColorBy;
  /** Line types ("f3") and slots ("t1") left out of the drawing. */
  hidden: ReadonlySet<string>;
  slotColors: string[];
  nozzleColor: string;
  /** True while the user orbits/zooms; huge prints switch to a lighter LOD. */
  interacting?: boolean;
}

const LOD_THRESHOLD = 350_000;
const LOD_TARGET = 220_000;
const MAX_PALETTE = 16;

/** Unit diamond prism: 4 outward-wound shaded sides (no hidden end caps). x = 0/1 along the move, y = across, z = up. */
function prismGeometry(): InstancedBufferGeometry {
  const corners = [
    [1, 0],
    [0, 1],
    [-1, 0],
    [0, -1],
  ] as const;
  const pos: number[] = [];
  const face: number[] = [];
  const idx: number[] = [];
  for (let i = 0; i < 4; i++) {
    const a = corners[i]!;
    const b = corners[(i + 1) % 4]!;
    const n = [a[0] + b[0], a[1] + b[1], 0];
    const v = pos.length / 3;
    for (const [sx, c] of [
      [0, a],
      [1, a],
      [0, b],
      [1, b],
    ] as const) {
      pos.push(sx, c[0], c[1]);
      face.push(...n);
    }
    idx.push(v, v + 2, v + 1, v + 2, v + 3, v + 1);
  }
  const g = new InstancedBufferGeometry();
  g.setAttribute("position", new Float32BufferAttribute(pos, 3));
  g.setAttribute("aFace", new Float32BufferAttribute(face, 3));
  g.setIndex(idx);
  return g;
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
  return new ShaderMaterial({
    side: FrontSide,
    uniforms: {
      uFeatureVis: { value: new Float32Array(MAX_PALETTE).fill(1) },
      uToolVis: { value: new Float32Array(MAX_PALETTE).fill(1) },
      uFeatureColors: { value: featureColors },
      uSlotColors: { value: slotColors },
      uColorMode: { value: withGradient ? 2 : 0 },
    },
    vertexShader: /* glsl */ `
      uniform float uFeatureVis[16];
      uniform float uToolVis[16];
      uniform vec3 uFeatureColors[16];
      uniform vec3 uSlotColors[16];
      uniform int uColorMode;
      attribute vec3 aFace;
      attribute vec3 aStart;
      attribute vec2 aEnd;
      attribute vec2 aSize;
      attribute vec2 aMeta;
      ${withGradient ? "attribute vec3 aColor;" : ""}
      varying vec3 vColor;
      varying vec3 vNormal;
      void main() {
        int fi = int(clamp(aMeta.x + 0.5, 0.0, 15.0));
        int ti = int(clamp(aMeta.y + 0.5, 0.0, 15.0));
        if (uFeatureVis[fi] < 0.5 || uToolVis[ti] < 0.5) {
          gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
          return;
        }
        vec2 d2 = aEnd - aStart.xy;
        float len = length(d2);
        vec2 dir = len > 1e-5 ? d2 / len : vec2(1.0, 0.0);
        vec3 D = vec3(dir, 0.0);
        vec3 P = vec3(-dir.y, dir.x, 0.0);
        vec3 U = vec3(0.0, 0.0, 1.0);
        float hw = aSize.x * 0.5;
        float hh = aSize.y * 0.5;
        vec3 p = aStart + D * (position.x * len + (position.x * 2.0 - 1.0) * hw) + P * (position.y * hw) + U * (position.z * hh);
        vNormal = normalize(normalMatrix * normalize(P * aFace.x * hh + U * aFace.y * hw + D * aFace.z));
        ${withGradient ? "vColor = aColor;" : "vColor = uColorMode == 0 ? uFeatureColors[fi] : uSlotColors[ti];"}
        gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
      }
    `,
    fragmentShader: FRAGMENT_SHADER,
  });
}

const TRAVEL = FEATURES.indexOf("travel");
const tmpColor = new Color();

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
  mat.uniforms.uColorMode!.value = colorBy === "feature" ? 0 : colorBy === "filament" ? 1 : 2;
}

/**
 * All layers in one immutable instanced buffer:
 * - `aMeta` uses compact `Uint8Array` (4x smaller than `Float32Array`).
 * - Palette modes (`feature` / `filament`) omit `aColor` completely on GPU.
 * - Gradient modes lazily allocate a normalized `Uint8Array` `aColor` (4x smaller than `Float32Array`).
 * - `lodGeometry` is only built when `total > LOD_THRESHOLD && interacting`.
 */
export function Toolpaths({ layers, upTo, moves, colorBy, hidden, slotColors, nozzleColor, interacting = false }: Props) {
  const gradient = isGradient(colorBy);
  const paletteMaterial = useMemo(() => createBeadMaterial(false), []);
  const gradientMaterial = useMemo(() => createBeadMaterial(true), []);
  const material = gradient ? gradientMaterial : paletteMaterial;
  useEffect(() => {
    return () => {
      paletteMaterial.dispose();
      gradientMaterial.dispose();
    };
  }, [paletteMaterial, gradientMaterial]);

  const base = useMemo(() => {
    let total = 0;
    for (const layer of layers) total += layer.features.length;

    const start = new Float32Array(total * 3);
    const end = new Float32Array(total * 2);
    const size = new Float32Array(total * 2);
    const meta = new Uint8Array(total * 2);
    const ends: number[] = [];

    let s = 0;
    let prevZ = 0;
    for (const layer of layers) {
      const layerH = Math.max(0.05, layer.z - prevZ);
      const len = layer.features.length;
      for (let i = 0; i < len; i++) {
        const f = layer.features[i]!;
        const t = layer.tools[i] ?? 0;
        const travel = f === TRAVEL;
        const h = travel ? 0.12 : layer.heights[i] || layerH;
        const w = travel ? 0.12 : layer.widths[i] || 0.42;
        const s2 = s * 2;
        const s3 = s * 3;
        const seg4 = i * 4;
        start[s3] = layer.segments[seg4]!;
        start[s3 + 1] = layer.segments[seg4 + 1]!;
        start[s3 + 2] = layer.z - h * 0.5;
        end[s2] = layer.segments[seg4 + 2]!;
        end[s2 + 1] = layer.segments[seg4 + 3]!;
        size[s2] = w;
        size[s2 + 1] = h;
        meta[s2] = f;
        meta[s2 + 1] = t;
        s++;
      }
      prevZ = layer.z;
      ends.push(s);
    }

    const g = prismGeometry();
    g.setAttribute("aStart", new InstancedBufferAttribute(start, 3));
    g.setAttribute("aEnd", new InstancedBufferAttribute(end, 2));
    g.setAttribute("aSize", new InstancedBufferAttribute(size, 2));
    g.setAttribute("aMeta", new InstancedBufferAttribute(meta, 2, false));
    g.instanceCount = total;

    return { geometry: g, total, start, end, size, meta, ends };
  }, [layers]);

  useEffect(() => () => base.geometry.dispose(), [base.geometry]);

  // Lazily build LOD geometry only once the user starts orbiting/zooming a massive print.
  const wantLod = interacting && base.total > LOD_THRESHOLD;
  const lodData = useMemo(() => {
    if (!wantLod) return null;
    const { total, start, end, size, meta } = base;
    const stride = Math.min(3, Math.max(2, Math.ceil(total / LOD_TARGET)));
    let lodCount = 0;
    for (const layer of layers) {
      const len = layer.features.length;
      for (let i = 0; i < len; i++) {
        if (layer.features[i] === 0 || i % stride === 0) lodCount++;
      }
    }
    const lStart = new Float32Array(lodCount * 3);
    const lEnd = new Float32Array(lodCount * 2);
    const lSize = new Float32Array(lodCount * 2);
    const lMeta = new Uint8Array(lodCount * 2);
    const lMap = new Uint32Array(lodCount);
    const lEnds: number[] = [];
    let ls = 0;
    let offset = 0;
    for (const layer of layers) {
      const len = layer.features.length;
      for (let i = 0; i < len; i++) {
        const f = layer.features[i]!;
        if (f === 0 || i % stride === 0) {
          const k = offset + i;
          const k2 = k * 2;
          const k3 = k * 3;
          const ls2 = ls * 2;
          const ls3 = ls * 3;
          lStart[ls3] = start[k3]!;
          lStart[ls3 + 1] = start[k3 + 1]!;
          lStart[ls3 + 2] = start[k3 + 2]!;
          lEnd[ls2] = end[k2]!;
          lEnd[ls2 + 1] = end[k2 + 1]!;
          lSize[ls2] = f === 0 ? size[k2]! : size[k2]! * 1.15;
          lSize[ls2 + 1] = size[k2 + 1]!;
          lMeta[ls2] = meta[k2]!;
          lMeta[ls2 + 1] = meta[k2 + 1]!;
          lMap[ls] = k;
          ls++;
        }
      }
      offset += len;
      lEnds.push(ls);
    }
    const lod = prismGeometry();
    lod.setAttribute("aStart", new InstancedBufferAttribute(lStart, 3));
    lod.setAttribute("aEnd", new InstancedBufferAttribute(lEnd, 2));
    lod.setAttribute("aSize", new InstancedBufferAttribute(lSize, 2));
    lod.setAttribute("aMeta", new InstancedBufferAttribute(lMeta, 2, false));
    lod.instanceCount = ls;
    return { geometry: lod, ends: lEnds, map: lMap, stride };
  }, [wantLod, base, layers]);

  useEffect(() => () => lodData?.geometry.dispose(), [lodData]);

  const meshRef = useRef<Mesh>(null);
  const invalidate = useThree((s) => s.invalidate);

  useLayoutEffect(() => {
    applyUniforms(material, hidden, colorBy, slotColors);
    invalidate();
  }, [material, hidden, colorBy, slotColors, invalidate]);

  // Gradient path: lazily allocate normalized Uint8Array aColor only while a gradient mode is active.
  useLayoutEffect(() => {
    if (!gradient) return;
    const { geometry, total } = base;
    let colorAttr = geometry.getAttribute("aColor") as InstancedBufferAttribute | undefined;
    let colors: Uint8Array;
    if (!colorAttr || colorAttr.array.length !== total * 3) {
      colors = new Uint8Array(total * 3);
      colorAttr = new InstancedBufferAttribute(colors, 3, true);
      geometry.setAttribute("aColor", colorAttr);
    } else {
      colors = colorAttr.array as Uint8Array;
    }

    const [lo, hi] = valueRange(colorBy, layers);
    let s = 0;
    for (const layer of layers) {
      const time = colorBy === "layerTime" ? layerSeconds(layer) : 0;
      const len = layer.features.length;
      for (let i = 0; i < len; i++) {
        const [r, g, b] = rampColor(valueOf(colorBy, layer, i, time), lo, hi);
        tmpColor.setRGB(r, g, b).convertLinearToSRGB();
        const s3 = s * 3;
        colors[s3] = Math.round(Math.max(0, Math.min(1, tmpColor.r)) * 255);
        colors[s3 + 1] = Math.round(Math.max(0, Math.min(1, tmpColor.g)) * 255);
        colors[s3 + 2] = Math.round(Math.max(0, Math.min(1, tmpColor.b)) * 255);
        s++;
      }
    }
    colorAttr.needsUpdate = true;

    if (lodData) {
      const lodMap = lodData.map;
      let lodAttr = lodData.geometry.getAttribute("aColor") as InstancedBufferAttribute | undefined;
      let lColors: Uint8Array;
      if (!lodAttr || lodAttr.array.length !== lodMap.length * 3) {
        lColors = new Uint8Array(lodMap.length * 3);
        lodAttr = new InstancedBufferAttribute(lColors, 3, true);
        lodData.geometry.setAttribute("aColor", lodAttr);
      } else {
        lColors = lodAttr.array as Uint8Array;
      }
      for (let ls = 0; ls < lodMap.length; ls++) {
        const k3 = lodMap[ls]! * 3;
        const ls3 = ls * 3;
        lColors[ls3] = colors[k3]!;
        lColors[ls3 + 1] = colors[k3 + 1]!;
        lColors[ls3 + 2] = colors[k3 + 2]!;
      }
      lodAttr.needsUpdate = true;
    }
    invalidate();
  }, [gradient, layers, colorBy, base, lodData, invalidate]);

  // Free the optional gradient color buffer immediately when returning to feature/filament mode.
  useEffect(() => {
    if (!gradient && base.geometry.hasAttribute("aColor")) {
      base.geometry.deleteAttribute("aColor");
      if (lodData?.geometry.hasAttribute("aColor")) {
        lodData.geometry.deleteAttribute("aColor");
      }
    }
  }, [gradient, base.geometry, lodData]);

  const top = Math.min(upTo, base.ends.length - 1);
  const layer = layers[top];
  const rawInLayer = layer ? layer.features.length : 0;
  const shownRaw = moves === null ? rawInLayer : Math.min(Math.max(moves, 0) + 1, rawInLayer);

  const visStart = top > 0 ? (base.ends[top - 1] ?? 0) : 0;
  const fullCount = visStart + shownRaw;
  const useLod = Boolean(lodData);
  const lodCount = lodData
    ? (() => {
        const lStart = top > 0 ? (lodData.ends[top - 1] ?? 0) : 0;
        const lEnd = top >= 0 ? (lodData.ends[top] ?? 0) : 0;
        const lCount = moves === null ? lEnd - lStart : Math.min(Math.ceil(shownRaw / lodData.stride), lEnd - lStart);
        return lStart + lCount;
      })()
    : 0;

  useLayoutEffect(() => {
    const active = meshRef.current?.geometry;
    if (active instanceof InstancedBufferGeometry) {
      active.instanceCount = useLod ? lodCount : fullCount;
    }
    invalidate();
  }, [base.geometry, lodData, fullCount, lodCount, useLod, invalidate]);

  const tip =
    layer && moves !== null && shownRaw > 0
      ? [layer.segments[(shownRaw - 1) * 4 + 2]!, layer.segments[(shownRaw - 1) * 4 + 3]!, layer.z]
      : null;

  return (
    <>
      <mesh ref={meshRef} geometry={lodData ? lodData.geometry : base.geometry} material={material} frustumCulled={false} raycast={() => null} />
      {tip && (
        <mesh position={[tip[0]!, tip[1]!, tip[2]! + 3.6]} rotation={[-Math.PI / 2, 0, 0]}>
          <coneGeometry args={[3, 7, 24]} />
          <meshStandardMaterial color={nozzleColor} emissive={nozzleColor} emissiveIntensity={0.35} />
        </mesh>
      )}
    </>
  );
}
