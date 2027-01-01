import { useFrame, useThree } from "@react-three/fiber";
import { useLayoutEffect, useRef } from "react";
import { type Camera, Vector3 } from "three";
import type { PartDrag } from "./PartDrag";
import { plateOffsets } from "./plateOffsets";

interface Props {
  bed: [number, number];
  /** How many plates there are (the grid depends on it). */
  count: number;
  open: number;
  drag: PartDrag;
}

const DURATION = 340;
const easeOutQuart = (t: number) => 1 - (1 - t) ** 4;

/** Whether the open plate is whole in the window. */
function inSight(camera: Camera, [w, d]: [number, number]): boolean {
  camera.updateMatrixWorld();
  return [[0, 0], [w, 0], [0, d], [w, d]].every(([x, y]) => {
    const at = new Vector3(x, y, 0).project(camera);
    return Math.abs(at.x) < 1 && Math.abs(at.y) < 1 && at.z < 1;
  });
}

/**
 * Makes opening another plate a slide instead of a cut. The open plate always
 * sits at the origin, so when it changes the whole grid moves under the
 * camera. Right after the change the camera is put where the old plate now
 * is (the picture doesn't change), then it glides back to the same view of
 * the new plate. A plate opened by taking one of its parts, or by dropping
 * one on it, only gets the first half: what is under the pointer stays there.
 * So does a plate that is already whole in the window, as when all are in view.
 */
export function PlateGlide({ bed, count, open, drag }: Props) {
  const camera = useThree((s) => s.camera);
  const controls = useThree((s) => s.controls) as unknown as { target: Vector3; update: () => void } | null;
  const invalidate = useThree((s) => s.invalidate);
  const last = useRef({ open, count });
  const glide = useRef<{ from: Vector3; left: Vector3; start: number | null } | null>(null);

  useLayoutEffect(() => {
    const before = last.current;
    last.current = { open, count };
    const still = before.open !== open && drag.takeStill();
    // After a plate is removed the numbers move, so that change just cuts.
    if (!controls || before.open === open || count < before.count || before.open >= count) return;
    // A glide still running finishes at once, so its leftover doesn't stay in the view.
    const running = glide.current;
    if (running) {
      camera.position.sub(running.left);
      controls.target.sub(running.left);
      glide.current = null;
    }
    // Measure where the target plate sat in the previous layout (covers "+ New plate" too).
    const targetInPrev = plateOffsets(before.count + 1, before.open, bed)[open];
    const [sx, sy] = targetInPrev ? [-targetInPrev[0], -targetInPrev[1]] : plateOffsets(count + 1, open, bed)[before.open]!;
    const shift = new Vector3(sx, sy, 0);
    camera.position.add(shift);
    controls.target.add(shift);
    controls.update();
    if (!still && !inSight(camera, bed)) glide.current = { from: shift, left: shift.clone(), start: null };
    invalidate();
  }, [open, count, bed, camera, controls, invalidate, drag]);

  useFrame(() => {
    const g = glide.current;
    if (!g || !controls) return;
    const now = performance.now();
    if (g.start === null) g.start = now;
    const t = Math.min(1, (now - g.start) / DURATION);
    // The part of the shift still to undo; move both by what changed since the last frame.
    const left = g.from.clone().multiplyScalar(1 - easeOutQuart(t));
    const step = new Vector3().subVectors(left, g.left);
    camera.position.add(step);
    controls.target.add(step);
    g.left = left;
    controls.update();
    if (t >= 1) glide.current = null;
    invalidate();
  });

  return null;
}
