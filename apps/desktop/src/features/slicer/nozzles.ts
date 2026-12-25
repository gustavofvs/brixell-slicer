import { type ColorChange, effectiveValues, type PlateObject, type SlicerState, slotCount, usedSlots } from "./state";
import type { MachineInfo, PrinterSetup } from "./types";

export const twoNozzles = (machine: MachineInfo): boolean => (machine.eachNozzle?.length ?? 0) > 1;

/** Whether the maker keeps this filament out of a nozzle. */
export function nozzleRefuses(setup: PrinterSetup, filament: string, nozzle: number): boolean {
  const material = setup.filaments.find((f) => f.name === filament)?.material;
  return material !== undefined && (setup.machine.eachNozzle?.[nozzle]?.refuses.includes(material) ?? false);
}

/** The nozzle that prints a slot, 0 the left one: the chosen one, or the main one unless it refuses the material. */
export function nozzleOf(s: Pick<SlicerState, "setup" | "slots" | "manualSwap">, slot: number): number {
  const main = s.setup?.machine.mainNozzle ?? 0;
  const own = s.slots[slot];
  if (!s.setup || !own || !twoNozzles(s.setup.machine)) return main;
  if (own.nozzle !== undefined && !s.manualSwap) return own.nozzle;
  // Swapped by hand, the spools take turns in one nozzle: the one that suits the first.
  const { filament } = s.manualSwap ? s.slots[0]! : own;
  return nozzleRefuses(s.setup, filament, main) && !nozzleRefuses(s.setup, filament, 1 - main) ? 1 - main : main;
}

/** Nozzles that print `objects`, supports included. */
function inUse(s: SlicerState, objects: PlateObject[], colors: ColorChange[]): number[] {
  const slots = usedSlots(objects, colors);
  const values = effectiveValues(s);
  if (values.enable_support === true)
    for (const id of ["support_filament", "support_interface_filament"]) {
      const n = Number(values[id]);
      if (n > 0 && n <= slotCount(s, objects, colors)) slots.push(n);
    }
  const nozzles = [...new Set(slots.map((n) => nozzleOf(s, n - 1)))].sort();
  return nozzles.length > 0 ? nozzles : [s.setup?.machine.mainNozzle ?? 0];
}

/** The printer with the bed and the height that every nozzle in use reaches; the same object when nothing changes. */
export function machineFor(s: SlicerState, objects: PlateObject[], colors: ColorChange[]): MachineInfo {
  const machine = s.setup!.machine;
  if (!twoNozzles(machine)) return machine;
  const nozzles = inUse(s, objects, colors).map((n) => machine.eachNozzle![n] ?? machine.eachNozzle![0]!);
  const blocked = [...new Map(nozzles.flatMap((n) => n.blocked).map((b) => [b.join(), b])).values()];
  const maxHeight = Math.min(...nozzles.map((n) => n.maxHeight));
  if (maxHeight === machine.maxHeight && JSON.stringify(blocked) === JSON.stringify(machine.blocked ?? [])) return machine;
  return { ...machine, blocked, maxHeight };
}
