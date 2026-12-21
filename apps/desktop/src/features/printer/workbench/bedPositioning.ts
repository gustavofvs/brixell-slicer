/**
 * Collision-safe bed positioning orchestrator for camera inspection & clean-bed calibration.
 *
 * Safety contract:
 * 1. NEVER sends `z home` (which would crash the nozzle into a part left on the bed).
 * 2. Lifts Z upward (`+z`) FIRST in safe <= 50 mm steps. If the first upward lift fails,
 *    positioning aborts immediately and NEVER proceeds to XY motion.
 * 3. Only runs motion when `config.autoPosition && online && !busy && axisMoveSupported`.
 * 4. Checks `AbortSignal` before every phase so the user can cancel immediately.
 * 5. Waits for visual frame stabilization before capturing 3 averaged frames.
 */

import type { MoveAxis, MoveDirection } from "../cloudApi";
import {
  analyzeBed,
  averageFrames,
  computeFrameDelta,
  computeGridSignature,
  frameMeanLuma,
  type BedCheckConfig,
  type BedCheckResult,
  type BedSignature,
  type FramePixels,
} from "./bedCheck";

export type BedCheckStage =
  | "connecting"
  | "lighting"
  | "liftingZ"
  | "homingXY"
  | "centeringBed"
  | "settling"
  | "capturing"
  | "analyzing";

export interface SafePositionDeps {
  online: boolean;
  busy: boolean;
  axisMoveSupported: boolean;
  lightSupported: boolean;
  lightOn: boolean;
  config: BedCheckConfig;
  signal: AbortSignal;
  onStage: (stage: BedCheckStage) => void;
  ensureCameraLive: () => Promise<boolean>;
  captureFrame: () => FramePixels | null;
  turnLightOn: () => Promise<void>;
  moveAxis: (axis: MoveAxis, direction: MoveDirection, distanceMm: number) => Promise<void>;
  sleep?: (ms: number, signal?: AbortSignal) => Promise<void>;
}

export type SafeInspectionOutcome =
  | { kind: "done"; result: BedCheckResult; frame: FramePixels }
  | { kind: "cancelled" }
  | { kind: "cameraFailed" }
  | { kind: "noFrame" }
  | { kind: "motionError"; error: unknown };

export type SafeCalibrationOutcome =
  | { kind: "done"; signature: BedSignature; framesUsed: number; positioned: boolean }
  | { kind: "cancelled" }
  | { kind: "cameraFailed" }
  | { kind: "noFrame" }
  | { kind: "motionError"; error: unknown };

function defaultSleep(ms: number, signal?: AbortSignal): Promise<void> {
  if (signal?.aborted) return Promise.resolve();
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      resolve();
    };
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

/** Splits any positive travel distance (mm) into safe chunks `<= maxChunkMm`. */
export function splitSafeSteps(totalMm: number, maxChunkMm = 50): number[] {
  const safeMax = Math.max(1, Math.round(maxChunkMm));
  let remaining = Math.max(0, Math.round(totalMm));
  const steps: number[] = [];
  while (remaining > 0) {
    const step = Math.min(safeMax, remaining);
    steps.push(step);
    remaining -= step;
  }
  return steps;
}

async function waitForInitialFrame(
  captureFrame: () => FramePixels | null,
  sleep: (ms: number, signal?: AbortSignal) => Promise<void>,
  signal: AbortSignal,
  timeoutMs = 4500,
): Promise<FramePixels | null> {
  const attempts = Math.max(1, Math.ceil(timeoutMs / 250));
  for (let i = 0; i < attempts; i++) {
    if (signal.aborted) return null;
    const frame = captureFrame();
    if (frame) return frame;
    await sleep(250, signal);
  }
  return null;
}

/**
 * Waits until the camera stream reports two consecutive low-delta frames,
 * confirming the bed has physically settled after motion.
 */
export async function waitForStableFrame(
  captureFrame: () => FramePixels | null,
  sleep: (ms: number, signal?: AbortSignal) => Promise<void>,
  signal: AbortSignal,
  opts: { minWaitMs: number; maxWaitMs: number; deltaThreshold?: number; pollMs?: number },
): Promise<FramePixels | null> {
  const pollMs = opts.pollMs ?? 280;
  const deltaThreshold = opts.deltaThreshold ?? 4.5;

  await sleep(opts.minWaitMs, signal);
  if (signal.aborted) return null;

  let prev = captureFrame();
  let stableStreak = 0;
  let waited = opts.minWaitMs;

  while (waited < opts.maxWaitMs) {
    await sleep(pollMs, signal);
    if (signal.aborted) return null;
    waited += pollMs;

    const cur = captureFrame();
    if (!cur) continue;
    if (prev && computeFrameDelta(prev, cur) < deltaThreshold) {
      stableStreak++;
      if (stableStreak >= 2) return cur;
    } else {
      stableStreak = 0;
    }
    prev = cur;
  }
  return prev ?? captureFrame();
}

type PositionResult =
  | { kind: "ok"; positioned: boolean; lightTried: boolean }
  | { kind: "cancelled" }
  | { kind: "cameraFailed" }
  | { kind: "noFrame" }
  | { kind: "motionError"; error: unknown };

async function prepareAndCapture(
  deps: SafePositionDeps,
): Promise<
  | { kind: "ready"; frame: FramePixels; framesUsed: number; positioned: boolean }
  | { kind: "cancelled" }
  | { kind: "cameraFailed" }
  | { kind: "noFrame" }
  | { kind: "motionError"; error: unknown }
> {
  const sleep = deps.sleep ?? defaultSleep;
  const checkAbort = () => deps.signal.aborted;

  if (checkAbort()) return { kind: "cancelled" };

  deps.onStage("connecting");
  const liveOk = await deps.ensureCameraLive();
  if (checkAbort()) return { kind: "cancelled" };
  if (!liveOk) return { kind: "cameraFailed" };

  const initialFrame = await waitForInitialFrame(deps.captureFrame, sleep, deps.signal);
  if (checkAbort()) return { kind: "cancelled" };
  if (!initialFrame) return { kind: "noFrame" };

  let lightTried = deps.lightOn;
  if (frameMeanLuma(initialFrame) < 26 && !lightTried && deps.lightSupported) {
    deps.onStage("lighting");
    lightTried = true;
    await deps.turnLightOn().catch(() => undefined);
    await sleep(900, deps.signal);
    if (checkAbort()) return { kind: "cancelled" };
  }

  const pos = await positionSafely(deps, sleep, lightTried);
  if (pos.kind !== "ok") return pos;
  lightTried = pos.lightTried;

  deps.onStage("capturing");
  let frames = await captureBurst(deps.captureFrame, sleep, deps.signal, 3, 220);
  if (checkAbort()) return { kind: "cancelled" };

  if (frames.length === 0) {
    const fallback = deps.captureFrame();
    if (!fallback) return { kind: "noFrame" };
    frames = [fallback];
  }

  let composite = averageFrames(frames);
  if (frameMeanLuma(composite) < 26 && !lightTried && deps.lightSupported) {
    deps.onStage("lighting");
    await deps.turnLightOn().catch(() => undefined);
    await sleep(800, deps.signal);
    if (checkAbort()) return { kind: "cancelled" };
    const retryFrames = await captureBurst(deps.captureFrame, sleep, deps.signal, 3, 220);
    if (retryFrames.length > 0) {
      frames = retryFrames;
      composite = averageFrames(frames);
    }
  }

  return { kind: "ready", frame: composite, framesUsed: frames.length, positioned: pos.positioned };
}

async function positionSafely(
  deps: SafePositionDeps,
  sleep: (ms: number, signal?: AbortSignal) => Promise<void>,
  lightTried: boolean,
): Promise<PositionResult> {
  const canMove = deps.config.autoPosition && deps.online && !deps.busy && deps.axisMoveSupported;
  if (!canMove) {
    return { kind: "ok", positioned: false, lightTried };
  }

  // 1. Lift Z FIRST in safe <= 50 mm chunks — NEVER send Z Home!
  const zSteps = splitSafeSteps(clamp(deps.config.zClearanceMm, 50, 150), 50);
  if (zSteps.length > 0) {
    deps.onStage("liftingZ");
    const firstZ = zSteps[0]!;
    try {
      await deps.moveAxis("z", "positive", firstZ);
    } catch (error) {
      // Abort motion safely: never home XY if the initial clearance lift failed.
      return { kind: "motionError", error };
    }
    await sleep(1400, deps.signal);
    if (deps.signal.aborted) return { kind: "cancelled" };

    // Remaining Z chunks may legitimately hit soft max_z if gantry is already high.
    for (let i = 1; i < zSteps.length; i++) {
      try {
        await deps.moveAxis("z", "positive", zSteps[i]!);
      } catch {
        break;
      }
      await sleep(1200, deps.signal);
      if (deps.signal.aborted) return { kind: "cancelled" };
    }
  }

  // 2. Home XY to move toolhead out of the camera view and zero Y cleanly.
  deps.onStage("homingXY");
  try {
    await deps.moveAxis("xy", "home", 0);
  } catch (error) {
    return { kind: "motionError", error };
  }
  await waitForStableFrame(deps.captureFrame, sleep, deps.signal, { minWaitMs: 2200, maxWaitMs: 6500 });
  if (deps.signal.aborted) return { kind: "cancelled" };

  // 3. Move the bed forward along +Y to the centered camera inspection pose.
  const ySteps = splitSafeSteps(clamp(deps.config.centerYMm, 50, 220), 50);
  if (ySteps.length > 0) {
    deps.onStage("centeringBed");
    for (const chunk of ySteps) {
      if (deps.signal.aborted) return { kind: "cancelled" };
      try {
        await deps.moveAxis("y", "positive", chunk);
      } catch (error) {
        return { kind: "motionError", error };
      }
      await sleep(1050, deps.signal);
    }
  }

  // 4. Wait until the plate physically stops vibrating and H.264 stream settles.
  deps.onStage("settling");
  await waitForStableFrame(deps.captureFrame, sleep, deps.signal, { minWaitMs: 900, maxWaitMs: 4000 });
  if (deps.signal.aborted) return { kind: "cancelled" };

  return { kind: "ok", positioned: true, lightTried };
}

async function captureBurst(
  captureFrame: () => FramePixels | null,
  sleep: (ms: number, signal?: AbortSignal) => Promise<void>,
  signal: AbortSignal,
  count: number,
  spacingMs: number,
): Promise<FramePixels[]> {
  const frames: FramePixels[] = [];
  for (let i = 0; i < count; i++) {
    if (signal.aborted) break;
    const f = captureFrame();
    if (f) frames.push(f);
    if (i < count - 1) await sleep(spacingMs, signal);
  }
  return frames;
}

/** Runs collision-safe positioning (when enabled & idle) followed by 3-frame bed analysis. */
export async function runSafeBedInspection(
  deps: SafePositionDeps,
  reference: BedSignature | null,
): Promise<SafeInspectionOutcome> {
  const prep = await prepareAndCapture(deps);
  if (prep.kind !== "ready") return prep;

  deps.onStage("analyzing");
  const result = analyzeBed(prep.frame, reference, deps.config.roi);
  return {
    kind: "done",
    frame: prep.frame,
    result: {
      ...result,
      framesUsed: prep.framesUsed,
      positioned: prep.positioned,
    },
  };
}

/** Runs the exact same collision-safe positioning and captures a clean v2 reference signature. */
export async function runSafeCleanCalibration(
  deps: SafePositionDeps,
): Promise<SafeCalibrationOutcome> {
  const prep = await prepareAndCapture(deps);
  if (prep.kind !== "ready") return prep;

  deps.onStage("analyzing");
  const signature = computeGridSignature(prep.frame, deps.config.roi, deps.config.centerYMm);
  return {
    kind: "done",
    signature,
    framesUsed: prep.framesUsed,
    positioned: prep.positioned,
  };
}
