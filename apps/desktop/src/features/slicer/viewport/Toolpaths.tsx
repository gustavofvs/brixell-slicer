import { useEffect, useMemo } from "react";
import { Color, DoubleSide, Float32BufferAttribute, InstancedBufferAttribute, InstancedBufferGeometry, ShaderMaterial } from "three";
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
}

/** Unit diamond prism: 4 shaded sides plus end caps. x = 0/1 along the move, y = across, z = up. */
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
    idx.push(v, v + 1, v + 2, v + 2, v + 1, v + 3);
  }
  for (const sx of [0, 1]) {
    const v = pos.length / 3;
    for (const c of corners) {
      pos.push(sx, c[0], c[1]);
      face.push(0, 0, sx === 0 ? -1 : 1);
    }
    idx.push(v, v + 1, v + 2, v, v + 2, v + 3);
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
  side: DoubleSide,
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
    void main() {
      vec3 n = normalize(vNormal);
      // A head light slightly above and to the left, like Orca's preview.
      vec3 L = normalize(vec3(-0.35, 0.55, 0.76));
      float diff = max(dot(n, L), 0.0);
      float spec = pow(max(dot(reflect(-L, n), vec3(0.0, 0.0, 1.0)), 0.0), 16.0);
      gl_FragColor = vec4(vColor * (0.42 + 0.68 * diff) + vec3(0.1) * spec, 1.0);
    }
  `,
});

const TRAVEL = FEATURES.indexOf("travel");

/** All layers in one instanced buffer; the slider only changes how many are drawn. */
export function Toolpaths({ layers, upTo, moves, colorBy, hidden, slotColors, nozzleColor }: Props) {
  const { geometry, ends } = useMemo(() => {
    const total = layers.reduce((n, l) => n + l.features.length, 0);
    const start = new Float32Array(total * 3);
    const end = new Float32Array(total * 2);
    const size = new Float32Array(total * 2);
    const colors = new Float32Array(total * 3);
    const ends: number[] = [];
    // The shader writes colors as they are, so they go in display (sRGB) values.
    const display = (c: Color) => c.clone().convertLinearToSRGB();
    const featureRgb = FEATURES.map((f) => display(new Color(FEATURE_COLORS[f])));
    const slotRgb = slotColors.map((c) => display(new Color(c)));
    const ramp = isGradient(colorBy) ? colorBy : null;
    const [lo, hi] = ramp ? valueRange(ramp, layers) : [0, 0];
    const tmp = new Color();
    let s = 0;
    let prevZ = 0;
    for (const layer of layers) {
      const time = ramp === "layerTime" ? layerSeconds(layer) : 0;
      const layerH = Math.max(0.05, layer.z - prevZ);
      for (let i = 0; i < layer.features.length; i++, s++) {
        const f = layer.features[i]!;
        // A hidden move gets no size, so the draw counts stay the same.
        const off = hidden.size > 0 && (hidden.has(`f${f}`) || hidden.has(`t${layer.tools[i]}`));
        const travel = f === TRAVEL;
        const h = travel ? 0.12 : layer.heights[i] || layerH;
        const w = travel ? 0.12 : layer.widths[i] || 0.42;
        start.set([layer.segments[i * 4]!, layer.segments[i * 4 + 1]!, layer.z - h / 2], s * 3);
        end.set([layer.segments[i * 4 + 2]!, layer.segments[i * 4 + 3]!], s * 2);
        size.set(off ? [0, 0] : [w, h], s * 2);
        let c: Color;
        if (ramp) {
          const [r, g, b] = rampColor(valueOf(ramp, layer, i, time), lo, hi);
          c = tmp.setRGB(r, g, b).convertLinearToSRGB();
        } else {
          c = colorBy === "feature" ? (featureRgb[f] ?? featureRgb[15]!) : (slotRgb[layer.tools[i]!] ?? slotRgb[0] ?? featureRgb[15]!);
        }
        colors.set([c.r, c.g, c.b], s * 3);
      }
      prevZ = layer.z;
      ends.push(s);
    }
    const g = prismGeometry();
    g.setAttribute("aStart", new InstancedBufferAttribute(start, 3));
    g.setAttribute("aEnd", new InstancedBufferAttribute(end, 2));
    g.setAttribute("aSize", new InstancedBufferAttribute(size, 2));
    g.setAttribute("aColor", new InstancedBufferAttribute(colors, 3));
    g.instanceCount = total;
    return { geometry: g, ends };
  }, [layers, colorBy, hidden, slotColors]);
  useEffect(() => () => geometry.dispose(), [geometry]);

  const top = Math.min(upTo, ends.length - 1);
  const layer = layers[top];
  const start = top > 0 ? (ends[top - 1] ?? 0) : 0;
  const inLayer = layer ? layer.features.length : 0;
  const shown = moves === null ? inLayer : Math.min(Math.max(moves, 0) + 1, inLayer);
  geometry.instanceCount = start + shown;

  // The nozzle sits at the end of the last move drawn, as in Anycubic Slicer Next.
  const tip = layer && moves !== null && shown > 0 ? [layer.segments[(shown - 1) * 4 + 2]!, layer.segments[(shown - 1) * 4 + 3]!, layer.z] : null;

  return (
    <>
      <mesh geometry={geometry} material={beadMaterial} frustumCulled={false} raycast={() => null} />
      {tip && (
        <mesh position={[tip[0]!, tip[1]!, tip[2]! + 3.6]} rotation={[-Math.PI / 2, 0, 0]}>
          <coneGeometry args={[3, 7, 24]} />
          <meshStandardMaterial color={nozzleColor} emissive={nozzleColor} emissiveIntensity={0.35} />
        </mesh>
      )}
    </>
  );
}
