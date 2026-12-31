import { useFrame, useThree } from "@react-three/fiber";
import { useEffect, useRef } from "react";
import type { PerspectiveCamera } from "three";
import { useGuideRequest } from "../guide/ask";

/** What Brix's card takes from the bottom, and half a small part above it (px). */
const TAKEN = 415 + 50;

/** How far up the middle of the picture has to go to clear the card, never out of sight. */
export const lift = (height: number) => Math.round(Math.min(height * 0.25, Math.max(0, TAKEN - height / 2)));

/** Slides the picture up while Brix asks, so the part he asks about stays in view. */
export function RoomForQuestions({ on }: { on: boolean }) {
  const camera = useThree((s) => s.camera) as PerspectiveCamera;
  const { width, height } = useThree((s) => s.size);
  const invalidate = useThree((s) => s.invalidate);
  const asking = useGuideRequest() !== null && on;
  const goal = asking ? lift(height) : 0;
  const now = useRef(0);

  useEffect(() => invalidate(), [goal, width, height, invalidate]);
  useEffect(() => () => camera.clearViewOffset(), [camera]);

  useFrame((_, delta) => {
    const view = camera.view;
    const set = view?.enabled ?? false;
    if (now.current === goal && (goal === 0 ? !set : set && view?.fullWidth === width && view.fullHeight === height)) return;
    const still = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    const next = goal + (now.current - goal) * Math.exp(-Math.min(delta, 0.05) * 12);
    now.current = still || Math.abs(next - goal) < 0.5 ? goal : next;
    if (now.current === 0) camera.clearViewOffset();
    else camera.setViewOffset(width, height, 0, now.current, width, height);
    if (now.current !== goal) invalidate();
  });
  return null;
}
