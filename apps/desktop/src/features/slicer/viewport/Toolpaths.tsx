import { useMemo } from "react";
import { BufferAttribute, BufferGeometry, Color } from "three";
import { FEATURES, type LayerPaths } from "../types";
import { FEATURE_COLORS } from "./colors";

interface Props {
  layers: LayerPaths[];
  /** Highest layer shown, from 0. */
  upTo: number;
  colorBy: "feature" | "filament";
  slotColors: string[];
}

/** All layers in one line buffer; the slider only changes how much is drawn. */
export function Toolpaths({ layers, upTo, colorBy, slotColors }: Props) {
  const { geometry, ends } = useMemo(() => {
    const total = layers.reduce((n, l) => n + l.features.length, 0);
    const positions = new Float32Array(total * 6);
    const colors = new Float32Array(total * 6);
    const ends: number[] = [];
    const featureRgb = FEATURES.map((f) => new Color(FEATURE_COLORS[f]));
    const slotRgb = slotColors.map((c) => new Color(c));
    let s = 0;
    for (const layer of layers) {
      for (let i = 0; i < layer.features.length; i++, s++) {
        const o = s * 6;
        positions.set([layer.segments[i * 4]!, layer.segments[i * 4 + 1]!, layer.z, layer.segments[i * 4 + 2]!, layer.segments[i * 4 + 3]!, layer.z], o);
        const c =
          colorBy === "feature"
            ? featureRgb[layer.features[i]!] ?? featureRgb[15]!
            : slotRgb[layer.tools[i]!] ?? slotRgb[0] ?? featureRgb[15]!;
        colors.set([c.r, c.g, c.b, c.r, c.g, c.b], o);
      }
      ends.push(s * 2);
    }
    const g = new BufferGeometry();
    g.setAttribute("position", new BufferAttribute(positions, 3));
    g.setAttribute("color", new BufferAttribute(colors, 3));
    return { geometry: g, ends };
  }, [layers, colorBy, slotColors]);

  const count = ends[Math.min(upTo, ends.length - 1)] ?? 0;
  geometry.setDrawRange(0, count);

  return (
    <lineSegments geometry={geometry}>
      <lineBasicMaterial vertexColors />
    </lineSegments>
  );
}
