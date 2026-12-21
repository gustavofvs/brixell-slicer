import { useThree } from "@react-three/fiber";
import { useEffect, useLayoutEffect, useMemo, useRef } from "react";
import { Color, Float32BufferAttribute, FrontSide, InstancedBufferAttribute, InstancedBufferGeometry, type Mesh, ShaderMaterial } from "three";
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
    // CCW outward winding for FrontSide backface culling.
    idx.push(v, v + 2, v + 1, v + 2, v + 3, v + 1);
  }
  const g = new InstancedBufferGeometry();
  g.setAttribute("position", new Float32BufferAttribute(pos, 3));
  g.setAttribute("aFace", new Float32BufferAttribute(face, 3));
  g.setIndex(idx);
  return g;
}

/**
 * Each move drawn as a shaded bead of plastic with its real width and layer
 * height, as Orca's preview draws it: one instance per move, the shape built
 * in the vertex shader, so a million moves stay a few dozen MB.
 */
const beadMaterial = new ShaderMaterial({
  side: FrontSide,
  vertexShader: /* glsl */ `
    attribute vec3 aFace;
    attribute vec3 aStart;
    attribute vec2 aEnd;
    attribute vec2 aSize;
    attribute vec3 aColor;
    varying vec3 vColor;
    varying vec3 vNormal;
    void main() {
      vec2 d2 = aEnd - aStart.xy;
      float len = length(d2);
      vec2 dir = len > 1e-5 ? d2 / len : vec2(1.0, 0.0);
      vec3 D = vec3(dir, 0.0);
      vec3 P = vec3(-dir.y, dir.x, 0.0);
      vec3 U = vec3(0.0, 0.0, 1.0);
      float hw = aSize.x * 0.5;
      float hh = aSize.y * 0.5;
      // Ends reach half a width past the point, so corners close like real plastic.
      vec3 p = aStart + D * (position.x * len + (position.x * 2.0 - 1.0) * hw) + P * (position.y * hw) + U * (position.z * hh);
      vNormal = normalize(normalMatrix * normalize(P * aFace.x * hh + U * aFace.y * hw + D * aFace.z));
      vColor = aColor;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
    }
  `,
  fragmentShader: /* glsl */ `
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
  `,
});

const TRAVEL = FEATURES.indexOf("travel");

/** All layers in one instanced buffer; the slider only changes how many are drawn. */
export function Toolpaths({ layers, upTo, moves, colorBy, hidden, slotColors, nozzleColor, interacting = false }: Props) {
  const { geometry, ends, lodGeometry, lodEnds, lodStride } = useMemo(() => {
    const hasHidden = hidden.size > 0;
    let visible = 0;
    for (const layer of layers) {
      const len = layer.features.length;
      if (!hasHidden) {
        visible += len;
        continue;
      }
      for (let i = 0; i < len; i++) {
        if (!hidden.has(`f${layer.features[i]}`) && !hidden.has(`t${layer.tools[i]}`)) visible++;
      }
    }

    const start = new Float32Array(visible * 3);
    const end = new Float32Array(visible * 2);
    const size = new Float32Array(visible * 2);
    const colors = new Float32Array(visible * 3);
    const ends: number[] = [];

    // The shader writes colors as they are, so they go in display (sRGB) values.
    const display = (c: Color) => c.clone().convertLinearToSRGB();
    const featureRgb = FEATURES.map((f) => display(new Color(FEATURE_COLORS[f])));
    const slotRgb = slotColors.map((c) => display(new Color(c)));
    const fallbackRgb = featureRgb[15]!;
    const ramp = isGradient(colorBy) ? colorBy : null;
    const [lo, hi] = ramp ? valueRange(ramp, layers) : [0, 0];
    const tmp = new Color();

    let s = 0;
    let prevZ = 0;
    for (const layer of layers) {
      const time = ramp === "layerTime" ? layerSeconds(layer) : 0;
      const layerH = Math.max(0.05, layer.z - prevZ);
      const len = layer.features.length;
      for (let i = 0; i < len; i++) {
        const f = layer.features[i]!;
        if (hasHidden && (hidden.has(`f${f}`) || hidden.has(`t${layer.tools[i]}`))) continue;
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
        let c: Color;
        if (ramp) {
          const [r, g, b] = rampColor(valueOf(ramp, layer, i, time), lo, hi);
          c = tmp.setRGB(r, g, b).convertLinearToSRGB();
        } else {
          c = colorBy === "feature" ? (featureRgb[f] ?? fallbackRgb) : (slotRgb[layer.tools[i]!] ?? slotRgb[0] ?? fallbackRgb);
        }
        colors[s3] = c.r;
        colors[s3 + 1] = c.g;
        colors[s3 + 2] = c.b;
        s++;
      }
      prevZ = layer.z;
      ends.push(s);
    }

    const g = prismGeometry();
    g.setAttribute("aStart", new InstancedBufferAttribute(start, 3));
    g.setAttribute("aEnd", new InstancedBufferAttribute(end, 2));
    g.setAttribute("aSize", new InstancedBufferAttribute(size, 2));
    g.setAttribute("aColor", new InstancedBufferAttribute(colors, 3));
    g.instanceCount = visible;

    let lod: InstancedBufferGeometry | null = null;
    let lEnds: number[] | null = null;
    let stride = 1;
    if (visible > LOD_THRESHOLD) {
      stride = Math.min(3, Math.max(2, Math.ceil(visible / LOD_TARGET)));
      let lodCount = 0;
      for (const layer of layers) {
        const len = layer.features.length;
        let keptInLayer = 0;
        for (let i = 0; i < len; i++) {
          const f = layer.features[i]!;
          if (hasHidden && (hidden.has(`f${f}`) || hidden.has(`t${layer.tools[i]}`))) continue;
          // Always preserve outer walls (f === 0) so the silhouette never vanishes while orbiting.
          if (f === 0 || keptInLayer % stride === 0) lodCount++;
          keptInLayer++;
        }
      }
      const lStart = new Float32Array(lodCount * 3);
      const lEnd = new Float32Array(lodCount * 2);
      const lSize = new Float32Array(lodCount * 2);
      const lColors = new Float32Array(lodCount * 3);
      lEnds = [];
      let ls = 0;
      let base = 0;
      for (const layer of layers) {
        const len = layer.features.length;
        let keptInLayer = 0;
        for (let i = 0; i < len; i++) {
          const f = layer.features[i]!;
          if (hasHidden && (hidden.has(`f${f}`) || hidden.has(`t${layer.tools[i]}`))) continue;
          const k = base + keptInLayer;
          if (f === 0 || keptInLayer % stride === 0) {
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
            lColors[ls3] = colors[k3]!;
            lColors[ls3 + 1] = colors[k3 + 1]!;
            lColors[ls3 + 2] = colors[k3 + 2]!;
            ls++;
          }
          keptInLayer++;
        }
        base += keptInLayer;
        lEnds.push(ls);
      }
      lod = prismGeometry();
      lod.setAttribute("aStart", new InstancedBufferAttribute(lStart, 3));
      lod.setAttribute("aEnd", new InstancedBufferAttribute(lEnd, 2));
      lod.setAttribute("aSize", new InstancedBufferAttribute(lSize, 2));
      lod.setAttribute("aColor", new InstancedBufferAttribute(lColors, 3));
      lod.instanceCount = ls;
    }

    return { geometry: g, ends, lodGeometry: lod, lodEnds: lEnds, lodStride: stride };
  }, [layers, colorBy, hidden, slotColors]);

  useEffect(() => () => geometry.dispose(), [geometry]);
  useEffect(() => () => lodGeometry?.dispose(), [lodGeometry]);

  const meshRef = useRef<Mesh>(null);
  const invalidate = useThree((s) => s.invalidate);
  const top = Math.min(upTo, ends.length - 1);
  const layer = layers[top];
  const rawInLayer = layer ? layer.features.length : 0;
  const shownRaw = moves === null ? rawInLayer : Math.min(Math.max(moves, 0) + 1, rawInLayer);

  const visStart = top > 0 ? (ends[top - 1] ?? 0) : 0;
  const visEnd = top >= 0 ? (ends[top] ?? 0) : 0;
  const visInLayer =
    moves === null
      ? visEnd - visStart
      : layer
        ? (() => {
            if (hidden.size === 0) return shownRaw;
            let count = 0;
            for (let i = 0; i < shownRaw; i++) {
              if (!hidden.has(`f${layer.features[i]}`) && !hidden.has(`t${layer.tools[i]}`)) count++;
            }
            return count;
          })()
        : 0;

  const fullCount = visStart + visInLayer;
  const useLod = Boolean(interacting && lodGeometry && lodEnds);
  const lodCount = useLod && lodEnds
    ? (() => {
        const lStart = top > 0 ? (lodEnds[top - 1] ?? 0) : 0;
        const lEnd = top >= 0 ? (lodEnds[top] ?? 0) : 0;
        const lCount = moves === null ? lEnd - lStart : Math.min(Math.ceil(visInLayer / lodStride), lEnd - lStart);
        return lStart + lCount;
      })()
    : 0;

  useLayoutEffect(() => {
    const active = meshRef.current?.geometry;
    if (active instanceof InstancedBufferGeometry) {
      active.instanceCount = useLod ? lodCount : fullCount;
    }
    invalidate();
  }, [geometry, lodGeometry, fullCount, lodCount, useLod, invalidate]);

  // The nozzle sits at the end of the last move drawn, as in Anycubic Slicer Next.
  const tip =
    layer && moves !== null && shownRaw > 0 ? [layer.segments[(shownRaw - 1) * 4 + 2]!, layer.segments[(shownRaw - 1) * 4 + 3]!, layer.z] : null;

  return (
    <>
      <mesh ref={meshRef} geometry={useLod && lodGeometry ? lodGeometry : geometry} material={beadMaterial} frustumCulled={false} raycast={() => null} />
      {tip && (
        <mesh position={[tip[0]!, tip[1]!, tip[2]! + 3.6]} rotation={[-Math.PI / 2, 0, 0]}>
          <coneGeometry args={[3, 7, 24]} />
          <meshStandardMaterial color={nozzleColor} emissive={nozzleColor} emissiveIntensity={0.35} />
        </mesh>
      )}
    </>
  );
}
