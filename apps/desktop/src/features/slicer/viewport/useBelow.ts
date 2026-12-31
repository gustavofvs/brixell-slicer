import { useFrame } from "@react-three/fiber";
import { useState } from "react";

/** Whether the camera is under the plate, looking up at the parts. Changes only when it crosses over. */
export function useBelow(): boolean {
  const [below, setBelow] = useState(false);
  useFrame(({ camera }) => {
    const now = camera.position.z < 0;
    if (now !== below) setBelow(now);
  });
  return below;
}
