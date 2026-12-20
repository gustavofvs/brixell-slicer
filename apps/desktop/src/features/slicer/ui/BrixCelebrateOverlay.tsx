import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import brixMascot from "@/assets/brand/brix-mascot.webp";
import { SplashSheen } from "@/components/ui/SplashSheen";
import { t } from "@/i18n/pt-BR";
import { BRIXELL_EASE } from "@/lib/motion";
import { useBrixCelebration } from "../brixCelebration";

const SPARKS = [
  { x: -58, y: -42, color: "bg-cyan-300", size: "size-2" },
  { x: 56, y: -44, color: "bg-primary", size: "size-2" },
  { x: -72, y: -4, color: "bg-sky-300", size: "size-1.5" },
  { x: 70, y: 2, color: "bg-emerald-300", size: "size-1.5" },
  { x: -34, y: -62, color: "bg-amber-300", size: "size-1.5" },
  { x: 34, y: -60, color: "bg-cyan-200", size: "size-1.5" },
] as const;

/**
 * Joyful Brix mascot celebration shown briefly when importing a model from the Hub
 * and transitioning into the Prepare workspace.
 */
export function BrixCelebrateOverlay() {
  const event = useBrixCelebration();
  const reduced = Boolean(useReducedMotion());

  return (
    <AnimatePresence>
      {event && (
        <motion.div
          key={event.seq}
          aria-live="polite"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={
            reduced
              ? { opacity: 0, transition: { duration: 0.16 } }
              : { opacity: 0, x: -72, y: 28, scale: 0.72, transition: { duration: 0.24, ease: BRIXELL_EASE } }
          }
          transition={{ duration: 0.16, ease: BRIXELL_EASE }}
          className="pointer-events-none absolute inset-0 z-40 flex flex-col items-center justify-center gap-3"
        >
          <div className="relative flex items-center justify-center">
            <motion.span
              aria-hidden="true"
              className="pointer-events-none absolute size-28 rounded-full bg-radial from-primary/45 via-cyan-400/20 to-transparent blur-lg"
              initial={reduced ? { opacity: 0.3 } : { opacity: 0, scale: 0.5 }}
              animate={reduced ? { opacity: 0.35 } : { opacity: [0, 0.9, 0.4], scale: [0.5, 1.35, 1.05] }}
              transition={{ duration: 0.72, ease: BRIXELL_EASE }}
            />

            {!reduced &&
              SPARKS.map((spark, i) => (
                <motion.span
                  key={i}
                  aria-hidden="true"
                  className={`pointer-events-none absolute rounded-full ${spark.color} ${spark.size}`}
                  initial={{ x: 0, y: 0, scale: 0, opacity: 0 }}
                  animate={{ x: spark.x, y: spark.y, scale: [0, 1.25, 0.2], opacity: [0, 1, 0] }}
                  transition={{ delay: 0.06 + i * 0.025, duration: 0.58, ease: BRIXELL_EASE }}
                />
              ))}

            <motion.img
              src={brixMascot}
              alt=""
              draggable={false}
              className="relative z-10 size-24 object-contain drop-shadow-[0_12px_22px_rgba(37,99,235,0.4)]"
              initial={reduced ? { opacity: 1 } : { y: 44, scale: 0.65, rotate: 0 }}
              animate={
                reduced
                  ? { opacity: 1 }
                  : {
                      y: [44, -30, 4, -18, 0],
                      rotate: [0, -11, 9, -6, 0],
                      scale: [0.65, 1.15, 0.94, 1.08, 1],
                    }
              }
              transition={{ duration: 0.72, ease: BRIXELL_EASE }}
            />
          </div>

          <motion.div
            initial={reduced ? { opacity: 0 } : { opacity: 0, y: 12, scale: 0.94 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            transition={{ delay: 0.08, duration: 0.28, ease: BRIXELL_EASE }}
            className="glass relative overflow-hidden rounded-full px-5 py-2 text-center shadow-pop"
          >
            <SplashSheen delay={0.08} className="opacity-75" />
            <p className="text-xs font-semibold text-foreground">{t.assistant.addedToPlate}</p>
            {event.title && <p className="max-w-[240px] truncate text-2xs text-muted-foreground">{event.title}</p>}
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
