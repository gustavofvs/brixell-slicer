import { useReducedMotion } from "motion/react";
import { useCallback, useState } from "react";
import brixMascot from "@/assets/brand/brix-mascot.webp";
import { cn } from "@/lib/utils";
import type { BrixGesture, BrixMood } from "../brixMotion";
import { BrixModel } from "./BrixModel";

interface BrixFaceProps {
  size?: number;
  mood?: BrixMood;
  gesture?: BrixGesture;
  /** The real 3D model. Leave it off where Brix is just an icon. */
  live?: boolean;
  /** With `live`: follows the pointer, waves, hops and can be spun by hand. */
  interactive?: boolean;
}

/**
 * Brix, the Brixell assistant. The picture shows at once and stays when motion
 * is reduced or there is no WebGL; the 3D model takes its place when it loads.
 */
export function BrixFace({ size = 56, mood = "idle", gesture, live = false, interactive = false }: BrixFaceProps) {
  const reduced = Boolean(useReducedMotion());
  const [ready, setReady] = useState(false);
  const onReady = useCallback(() => setReady(true), []);
  const model = live && !reduced;

  return (
    <span
      aria-hidden="true"
      data-brix=""
      className={cn("relative inline-flex shrink-0 items-center justify-center select-none", interactive && model && "touch-none")}
      style={{ width: size, height: size }}
    >
      <span className={cn("absolute inset-0 drop-shadow-[0_4px_10px_rgba(0,0,0,0.2)]", mood !== "sleep" && "brix-float")}>
        {!(model && ready) && <img src={brixMascot} alt="" draggable={false} className="size-full object-contain" />}
        {model && <BrixModel size={size} mood={mood} gesture={gesture} interactive={interactive} onReady={onReady} />}
      </span>
    </span>
  );
}
