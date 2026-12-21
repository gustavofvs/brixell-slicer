import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import brixMascot from "@/assets/brand/brix-mascot.webp";
import { BRIXELL_EASE } from "@/lib/motion";
import { useBrixCelebration } from "../brixCelebration";

/**
 * Minimal Astro Bot–inspired celebration: just Brix popping into center stage,
 * playfully bobbing/tilting its head, and fading smoothly back down.
 * No speech bubble, no confetti, no glow — pure expressive mascot motion.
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
          <motion.img
            src={brixMascot}
            alt=""
            draggable={false}
            className="size-44 object-contain drop-shadow-[0_14px_24px_rgba(0,0,0,0.22)] select-none"
            initial={reduced ? { opacity: 0, scale: 0.92 } : { y: 120, scale: 0.55, rotate: 0, opacity: 0 }}
            animate={
              reduced
                ? { opacity: 1, scale: 1 }
                : {
                    opacity: [0, 1, 1, 1, 1],
                    y: [120, -18, 8, -10, 0],
                    rotate: [0, -14, 13, -10, 8, -4, 0],
                    scaleX: [0.65, 1.12, 0.92, 1.08, 0.96, 1],
                    scaleY: [0.55, 1.16, 0.88, 1.1, 0.95, 1],
                  }
            }
            exit={reduced ? { opacity: 0, scale: 0.94 } : { y: 64, scale: 0.72, opacity: 0, transition: { duration: 0.24, ease: BRIXELL_EASE } }}
            transition={{ duration: 0.88, ease: BRIXELL_EASE }}
          />
        </motion.div>
      )}
    </AnimatePresence>
  );
}
