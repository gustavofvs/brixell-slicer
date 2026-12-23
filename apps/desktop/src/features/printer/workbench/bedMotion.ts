/**
 * Moves the bed and photographs the plate at each position.
 *
 * The cloud answers "order received", never "done", so nothing here trusts an
 * order: each move has to show in the picture before the next one is sent.
 *
 * 1. Z never goes down and is never homed: the nozzle would hit a part.
 * 2. Z goes up first. Only when the picture (or the person, when the camera can't
 *    see it) confirms it does the bed move under the nozzle.
 * 3. A move that doesn't show stops everything. A cancel sends no further order.
 */

import type { MoveAxis, MoveDirection } from "../cloudApi";
import type { Burst } from "./bedApi";

export const FRAME_WIDTH = 640;
export const FRAME_HEIGHT = 360;
const FRAME_BYTES = FRAME_WIDTH * FRAME_HEIGHT * 4;

/** Each upward step; the second one only adds room and may be refused at the top. */
const LIFT_MM = 50;
/**
 * Longest single order. Each position is one order: between two, the bed could
 * stop long enough to be photographed halfway.
 */
const STEP_MM = 100;
const BURST = 5;
const BURST_GAP_MS = 240;
const POLL_MS = 250;

export type BedStage = "camera" | "light" | "lift" | "home" | "position" | "judge";

export type PhotographResult =
  | { kind: "done" }
  | { kind: "cancelled" }
  /** No picture arrived. */
  | { kind: "noPicture" }
  /** The nozzle wasn't seen going up, so the bed stayed still. */
  | { kind: "liftNotSeen" }
  /** The bed was told to move and the picture didn't change. */
  | { kind: "bedStill" }
  | { kind: "failed"; error: unknown };

export interface MotionDeps {
  /** Bed positions, in mm, in growing order. */
  positions: number[];
  /** Two when learning the empty plate, one when checking it. */
  rounds: 1 | 2;
  signal: AbortSignal;
  onStage: (stage: BedStage, step: number, of: number) => void;
  startCamera: () => Promise<boolean>;
  /** The current picture, RGBA, FRAME_WIDTH × FRAME_HEIGHT. */
  capture: () => Uint8ClampedArray | null;
  lightOn: () => Promise<void>;
  move: (axis: MoveAxis, direction: MoveDirection, distanceMm: number) => Promise<void>;
  /**
   * Asks the person whether the nozzle went up. Without it (nobody around) an
   * unseen lift stops the check.
   */
  confirmLift?: () => Promise<boolean>;
  /** Asks even when the picture shows it: the first time on this printer. */
  alwaysConfirmLift?: boolean;
  onPictures: (positionMm: number, round: number, burst: Burst) => Promise<void>;
  sleep?: (ms: number) => Promise<void>;
}

/** Positions that show the whole plate from several angles, for a bed this deep. */
export function defaultPositions(depthMm: number): number[] {
  // The printer takes at most 100 mm in one order.
  const first = Math.min(depthMm * 0.38, 100);
  const step = Math.min((depthMm * 0.96 - first) / 3, 100);
  return [0, 1, 2, 3].map((i) => Math.round((first + step * i) / 5) * 5);
}

const BLOCK = 20;
/** Average change of a block, in grey levels, that isn't video noise. */
const BLOCK_CHANGE = 9;

/** Blocks of the picture that changed: a move changes several at once, noise none. */
export function changedBlocks(a: Uint8ClampedArray, b: Uint8ClampedArray): number {
  if (a.length !== FRAME_BYTES || b.length !== FRAME_BYTES) return 0;
  let changed = 0;
  for (let by = 0; by < FRAME_HEIGHT; by += BLOCK) {
    for (let bx = 0; bx < FRAME_WIDTH; bx += BLOCK) {
      let sum = 0;
      let count = 0;
      for (let y = by; y < by + BLOCK; y += 2) {
        for (let x = bx; x < bx + BLOCK; x += 2) {
          const i = (y * FRAME_WIDTH + x) * 4;
          // Green carries most of the brightness.
          sum += Math.abs((a[i + 1] ?? 0) - (b[i + 1] ?? 0));
          count++;
        }
      }
      if (sum / count > BLOCK_CHANGE) changed++;
    }
  }
  return changed;
}

const MOVED_BLOCKS = 3;

class Stop extends Error {
  constructor(readonly result: PhotographResult) {
    super(result.kind);
  }
}

export async function photographPlate(deps: MotionDeps): Promise<PhotographResult> {
  try {
    await run(deps);
    return { kind: "done" };
  } catch (e) {
    if (e instanceof Stop) return e.result;
    return deps.signal.aborted ? { kind: "cancelled" } : { kind: "failed", error: e };
  }
}

async function run(deps: MotionDeps): Promise<void> {
  const wait = deps.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  const checkCancelled = () => {
    if (deps.signal.aborted) throw new Stop({ kind: "cancelled" });
  };
  const sleep = async (ms: number) => {
    await wait(ms);
    checkCancelled();
  };
  const move: MotionDeps["move"] = async (...order) => {
    checkCancelled();
    await deps.move(...order);
    checkCancelled();
  };

  /** Waits for the picture to stand still. */
  const stillPicture = async (): Promise<Uint8ClampedArray> => {
    let before: Uint8ClampedArray | null = null;
    let calm = 0;
    for (let waited = 0; waited < 15_000; waited += POLL_MS) {
      const now = deps.capture();
      calm = now && before && changedBlocks(before, now) === 0 ? calm + 1 : 0;
      if (now && calm >= 4) return now;
      before = now ?? before;
      await sleep(POLL_MS);
    }
    // Someone may be moving behind the printer; the judge deals with that.
    if (before) return before;
    throw new Stop({ kind: "noPicture" });
  };
  /** Waits for a move to show, then for it to end. False when it never shows. */
  const sawMove = async (from: Uint8ClampedArray, forMs: number): Promise<boolean> => {
    for (let waited = 0; waited < forMs; waited += POLL_MS) {
      await sleep(POLL_MS);
      const now = deps.capture();
      if (now && changedBlocks(from, now) >= MOVED_BLOCKS) {
        // It has to stay changed once everything is still: not a passer-by.
        return changedBlocks(from, await stillPicture()) >= MOVED_BLOCKS;
      }
    }
    return false;
  };

  const steps = deps.positions.length * deps.rounds;
  checkCancelled();
  deps.onStage("camera", 0, steps);
  if (!(await deps.startCamera())) throw new Stop({ kind: "noPicture" });
  checkCancelled();

  // Always lit, so the pictures match those of the empty plate.
  deps.onStage("light", 0, steps);
  await deps.lightOn().catch(() => undefined);
  await sleep(1200);

  deps.onStage("lift", 0, steps);
  let still = await stillPicture();
  await move("z", "positive", LIFT_MM);
  let seen = await sawMove(still, 8000);
  if ((!seen || deps.alwaysConfirmLift) && deps.confirmLift) {
    seen = await deps.confirmLift();
    checkCancelled();
  }
  if (!seen) throw new Stop({ kind: "liftNotSeen" });
  // Room for tall parts. Refused when already near the top, which is fine.
  await move("z", "positive", LIFT_MM).catch((e: unknown) => {
    if (e instanceof Stop) throw e;
  });
  await sleep(4000);

  for (let round = 0; round < deps.rounds; round++) {
    deps.onStage("home", round * deps.positions.length, steps);
    await move("xy", "home", 0);
    await sleep(3000);
    still = await stillPicture();
    let at = 0;
    for (const [n, position] of deps.positions.entries()) {
      const step = round * deps.positions.length + n;
      deps.onStage("position", step, steps);
      while (at < position) {
        const distance = Math.min(STEP_MM, position - at);
        await move("y", "positive", distance);
        at += distance;
      }
      if (!(await sawMove(still, 10_000))) throw new Stop({ kind: "bedStill" });
      still = await stillPicture();

      const pixels = new Uint8Array(FRAME_BYTES * BURST);
      for (let shot = 0; shot < BURST; shot++) {
        const picture = deps.capture();
        if (picture?.length !== FRAME_BYTES) throw new Stop({ kind: "noPicture" });
        pixels.set(picture, shot * FRAME_BYTES);
        await sleep(BURST_GAP_MS);
      }
      await deps.onPictures(position, round, { width: FRAME_WIDTH, height: FRAME_HEIGHT, pixels });
      checkCancelled();
    }
  }
  deps.onStage("judge", steps, steps);
}
