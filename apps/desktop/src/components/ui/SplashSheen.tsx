import { motion, useReducedMotion } from "motion/react";
import { BRIXELL_SWEEP } from "@/lib/motion";
import { cn } from "@/lib/utils";

/**
 * One-shot diagonal light sweep inspired by the startup splash logo gleam.
 * GPU-composited and completely idle once finished.
 */
export function SplashSheen({ delay = 0.06, className }: { delay?: number; className?: string }) {
  const reduced = Boolean(useReducedMotion());
  if (reduced) return null;

  return (
    <div aria-hidden="true" className={cn("pointer-events-none absolute inset-0 overflow-hidden rounded-[inherit]", className)}>
      <motion.div
        initial={{ x: "-130%", opacity: 0 }}
        animate={{ x: "140%", opacity: [0, 1, 0] }}
        transition={{ delay, duration: 0.65, ease: BRIXELL_SWEEP }}
        className="h-full w-1/2 -skew-x-12 bg-gradient-to-r from-transparent via-white/25 to-transparent"
      />
    </div>
  );
}
