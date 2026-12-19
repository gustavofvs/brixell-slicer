import { useMemo } from "react";
import { BufferAttribute, BufferGeometry, Color } from "three";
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

/** All layers in one line buffer; the slider only changes how much is drawn. */
export function Toolpaths({ layers, upTo, moves, colorBy, hidden, slotColors, nozzleColor }: Props) {
  const { geometry, ends } = useMemo(() => {
    const total = layers.reduce((n, l) => n + l.features.length, 0);
    const positions = new Float32Array(total * 6);
    const colors = new Float32Array(total * 6);
    const ends: number[] = [];
    const featureRgb = FEATURES.map((f) => new Color(FEATURE_COLORS[f]));
    const slotRgb = slotColors.map((c) => new Color(c));
    const ramp = isGradient(colorBy) ? colorBy : null;
    const [lo, hi] = ramp ? valueRange(ramp, layers) : [0, 0];
    let s = 0;
    for (const layer of layers) {
      const time = ramp === "layerTime" ? layerSeconds(layer) : 0;
      for (let i = 0; i < layer.features.length; i++, s++) {
        const o = s * 6;
        const x1 = layer.segments[i * 4]!;
        const y1 = layer.segments[i * 4 + 1]!;
        // A hidden segment collapses to a point, so the draw counts stay the same.
        const off = hidden.size > 0 && (hidden.has(`f${layer.features[i]}`) || hidden.has(`t${layer.tools[i]}`));
        positions.set(off ? [x1, y1, layer.z, x1, y1, layer.z] : [x1, y1, layer.z, layer.segments[i * 4 + 2]!, layer.segments[i * 4 + 3]!, layer.z], o);
        if (ramp) {
          const [r, g, b] = rampColor(valueOf(ramp, layer, i, time), lo, hi);
          colors.set([r, g, b, r, g, b], o);
          continue;
        }
        const c = colorBy === "feature" ? (featureRgb[layer.features[i]!] ?? featureRgb[15]!) : (slotRgb[layer.tools[i]!] ?? slotRgb[0] ?? featureRgb[15]!);
        colors.set([c.r, c.g, c.b, c.r, c.g, c.b], o);
      }
      ends.push(s * 2);
    }
    const g = new BufferGeometry();
    g.setAttribute("position", new BufferAttribute(positions, 3));
    g.setAttribute("color", new BufferAttribute(colors, 3));
    return { geometry: g, ends };
  }, [layers, colorBy, hidden, slotColors]);

  const top = Math.min(upTo, ends.length - 1);
  const layer = layers[top];
  const start = top > 0 ? (ends[top - 1] ?? 0) : 0;
  const inLayer = layer ? layer.features.length : 0;
  const shown = moves === null ? inLayer : Math.min(Math.max(moves, 0) + 1, inLayer);
  geometry.setDrawRange(0, start + shown * 2);

  // The nozzle sits at the end of the last move drawn, as in Anycubic Slicer Next.
  const tip = layer && moves !== null && shown > 0 ? [layer.segments[(shown - 1) * 4 + 2]!, layer.segments[(shown - 1) * 4 + 3]!, layer.z] : null;

  return (
    <>
      <lineSegments geometry={geometry}>
        <lineBasicMaterial vertexColors />
      </lineSegments>
      {tip && (
        <mesh position={[tip[0]!, tip[1]!, tip[2]! + 3.6]} rotation={[-Math.PI / 2, 0, 0]}>
          <coneGeometry args={[3, 7, 24]} />
          <meshStandardMaterial color={nozzleColor} emissive={nozzleColor} emissiveIntensity={0.35} />
        </mesh>
      )}
    </>
  );
}
