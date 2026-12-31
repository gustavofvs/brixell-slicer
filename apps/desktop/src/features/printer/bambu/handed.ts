/**
 * A plate handed to Bambu Connect starts there, out of this app's sight. The linked
 * printers of its model are told to expect it, so when one prints it the panel knows
 * the real part, its color changes and the parts that can be left out.
 */

import type { FilamentSwap } from "../../slicer/types";
import { bambuApi } from "../bambuApi";
import { keepColorPlan } from "../colorPlan";
import { keepPart, partOf } from "../livePart";
import { modelKey } from "../mapping";

export interface HandedPlate {
  name: string;
  gcode: string;
  /** CSS colors by filament. */
  colors: string[];
  byHand: boolean;
  layers: number;
  seconds: number;
  changes: Pick<FilamentSwap, "layer" | "to" | "seconds">[];
}

const RUNNING = ["preparing", "printing", "paused"];

export async function expectHanded(model: string, plate: HandedPlate): Promise<void> {
  const printers = await bambuApi.printers().catch(() => []);
  await Promise.all(
    printers
      .filter((p) => modelKey(p.model) === modelKey(model))
      .map(async ({ id }) => {
        const job = await bambuApi.job(id).catch(() => null);
        // Still on a print of ours: what is known of that one is worth more.
        if (job && RUNNING.includes(job.state) && partOf(job)) return;
        const jobBefore = job?.projectId ?? null;
        await keepPart(id, plate.gcode, { name: plate.name, jobBefore, colors: plate.colors });
        keepColorPlan(id, {
          name: plate.name,
          jobBefore,
          byHand: plate.byHand,
          layers: plate.layers,
          seconds: plate.seconds,
          changes: plate.changes.map(({ layer, to, seconds }) => ({ layer, to, seconds })),
          // Which spool feeds each one is chosen in Bambu Connect.
          colors: Object.fromEntries(plate.colors.map((color, i) => [i + 1, { color, slot: null }])),
        });
      }),
  );
}
