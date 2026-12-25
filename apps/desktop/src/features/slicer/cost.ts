import type { CostBreakdown, CostInputs, GcodeSummary } from "./types";

const cents = (v: number) => Math.round(v * 100) / 100;

/**
 * What a sliced plate costs with the person's numbers, the same account as `cost::compute` in Rust.
 * Here it follows a new price at once, without slicing again.
 */
export function costOf(summary: Pick<GcodeSummary, "gramsPerFilament" | "printSeconds">, inputs: CostInputs): CostBreakdown {
  const hours = summary.printSeconds / 3600;
  const filament = summary.gramsPerFilament.reduce((sum, g, i) => sum + (g / 1000) * (inputs.pricePerKg[i] ?? inputs.pricePerKg[0] ?? 100), 0);
  const energy = (inputs.printerWatts / 1000) * hours * inputs.energyPriceKwh;
  const machineWear = (inputs.printerPrice / inputs.printerLifetimeHours) * hours;
  const base = filament + energy + machineWear;
  // With a failure rate f, on average 1/(1-f) prints are needed per good one.
  const failures = base * (1 / (1 - inputs.failureRate) - 1);
  return { filament: cents(filament), energy: cents(energy), machineWear: cents(machineWear), failures: cents(failures), total: cents(base + failures) };
}
