import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { BRIXELL_EASE } from "@/lib/motion";
import { useBrixCelebration } from "../brixCelebration";
import type { BrixGesture } from "../brixMotion";
import { BrixFace } from "./Brix";

const REACTIONS: BrixGesture[] = ["cheer", "flip", "dance"];

/**
 * Celebrates a model landing on the plate: Brix pops up in the middle, does one
 * of his moves, a different one each time, and drops out. No bubble, no confetti.
 */
export function BrixCelebrateOverlay() {
  const event = useBrixCelebration();
  const reduced = Boolean(useReducedMotion());

  return (
    <AnimatePresence>
      {event && (
        <motion.div
          key={event.seq}
          aria-hidden="true"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0, transition: { duration: 0.24, ease: BRIXELL_EASE } }}
          transition={{ duration: 0.16, ease: BRIXELL_EASE }}
          className="pointer-events-none absolute inset-0 z-50 flex items-center justify-center bg-background/35 backdrop-blur-sm"
        >
          <motion.div
            initial={reduced ? { opacity: 0, scale: 0.92 } : { y: 90, scale: 0.55, opacity: 0 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={reduced ? { opacity: 0, scale: 0.94 } : { y: 64, scale: 0.72, opacity: 0, transition: { duration: 0.24, ease: BRIXELL_EASE } }}
            transition={reduced ? { duration: 0.2, ease: BRIXELL_EASE } : { type: "spring", stiffness: 420, damping: 22 }}
          >
            <BrixFace size={190} live gesture={REACTIONS[event.seq % REACTIONS.length]} />
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
