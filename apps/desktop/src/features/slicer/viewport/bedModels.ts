import kobra4Stl from "@/assets/beds/kobra4-plate.stl?url";
import kobra4Svg from "@/assets/beds/kobra4-plate.svg?url";
import type { MachineInfo } from "../types";
import type { Box } from "../geometry";

/**
 * The real build plate of a printer, drawn as Orca, Bambu Studio and Anycubic
 * Slicer Next draw it: their plate model (an STL) and what is printed on the
 * sheet. See src/assets/beds/NOTICE.md for where they come from.
 */
export interface BedModel {
  /** Null draws a generic sheet of the bed's size. */
  stl: string | null;
  /** The maker's own print (an SVG over the plate's footprint); null prints the names below. */
  texture: string | null;
  maker: string;
  name: string;
  /** A round bed, as wide as it is deep. */
  round: boolean;
  /** Where the printer cannot print. */
  blocked: Box[];
}

const files = import.meta.glob<string>("@/assets/beds/*.stl", { eager: true, query: "?url", import: "default" });
const PLATES = new Map(Object.entries(files).map(([path, url]) => [path.replace(/^.*\/|\.stl$/g, ""), url]));

export type BedMachine = Pick<MachineInfo, "name" | "model" | "vendor" | "bedPolygon" | "blocked" | "plate">;

export function bedModelFor(machine: BedMachine): BedModel {
  const maker = machine.vendor ?? "";
  const name = maker && machine.model.startsWith(maker) ? machine.model.slice(maker.length).trim() : machine.model;
  const round = machine.bedPolygon.length > 8;
  const about = {
    maker,
    name,
    round,
    // The corners around a round bed are simply not there.
    blocked: round ? [] : (machine.blocked ?? []).map(([minX, minY, maxX, maxY]) => ({ minX, minY, maxX, maxY })),
  };
  if (/kobra\s*4(?!\s*max)/i.test(machine.model)) return { ...about, stl: kobra4Stl, texture: kobra4Svg };
  return { ...about, stl: (machine.plate && PLATES.get(machine.plate)) || null, texture: null };
}
