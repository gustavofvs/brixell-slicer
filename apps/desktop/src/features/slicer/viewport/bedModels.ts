import kobra4Stl from "@/assets/beds/kobra4-plate.stl?url";
import kobra4Svg from "@/assets/beds/kobra4-plate.svg?url";

/**
 * The real build plate of a printer, drawn as Orca and Anycubic Slicer Next
 * draw it: their plate model (an STL centred on the bed) and the texture
 * printed on the sheet (an SVG over the model's footprint). See
 * src/assets/beds/NOTICE.md for where they come from.
 */
export interface BedModel {
  stl: string;
  texture: string;
}

const MODELS: { match: RegExp; model: BedModel }[] = [{ match: /kobra\s*4/i, model: { stl: kobra4Stl, texture: kobra4Svg } }];

export function bedModelFor(machine: string): BedModel | null {
  return MODELS.find((m) => m.match.test(machine))?.model ?? null;
}
