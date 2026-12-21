import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import brixMascot from "@/assets/brand/brix-mascot.webp";
import { SplashSheen } from "@/components/ui/SplashSheen";
import { t } from "@/i18n/pt-BR";
import { BRIXELL_EASE } from "@/lib/motion";
import { useBrixCelebration } from "../brixCelebration";

const SPARKS = [
  { x: -92, y: -64, color: "bg-cyan-300", size: "size-2.5" },
  { x: 90, y: -66, color: "bg-primary", size: "size-2.5" },
  { x: -116, y: -8, color: "bg-sky-300", size: "size-2" },
  { x: 114, y: -4, color: "bg-emerald-300", size: "size-2" },
  { x: -58, y: -96, color: "bg-amber-300", size: "size-2" },
  { x: 58, y: -92, color: "bg-cyan-200", size: "size-2" },
  { x: -84, y: 48, color: "bg-violet-300", size: "size-2" },
  { x: 84, y: 50, color: "bg-amber-200", size: "size-2" },
  { x: -24, y: -112, color: "bg-pink-300", size: "size-1.5" },
  { x: 26, y: -108, color: "bg-emerald-200", size: "size-1.5" },
] as const;

/**
 * Center-stage joyful Brix mascot celebration shown briefly over a blurred backdrop
 * when importing a model from the Hub into the Prepare workspace.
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
          exit={{ opacity: 0, transition: { duration: 0.26, ease: BRIXELL_EASE } }}
          transition={{ duration: 0.18, ease: BRIXELL_EASE }}
          className="pointer-events-none absolute inset-0 z-50 flex flex-col items-center justify-center bg-background/72 backdrop-blur-md"
        >
          <div className="relative flex flex-col items-center gap-3">
            {/* Playful comic speech bubble popping above Brix */}
            <motion.div
              initial={reduced ? { opacity: 0 } : { opacity: 0, y: 18, scale: 0.65, rotate: -6 }}
              animate={reduced ? { opacity: 1 } : { opacity: 1, y: 0, scale: [0.65, 1.12, 0.98, 1], rotate: [-6, 4, -2, 0] }}
              exit={reduced ? { opacity: 0 } : { opacity: 0, y: -16, scale: 0.8, transition: { duration: 0.2 } }}
              transition={{ delay: 0.08, duration: 0.45, ease: BRIXELL_EASE }}
              className="relative z-20 rounded-full border border-primary/35 bg-card px-6 py-2.5 shadow-pop"
            >
              <span className="font-num text-lg font-extrabold tracking-tight text-foreground">{event.cheer}</span>
              <span
                aria-hidden="true"
                className="absolute -bottom-1.5 left-1/2 size-3 -translate-x-1/2 rotate-45 border-r border-b border-primary/35 bg-card"
              />
            </motion.div>

            {/* Jumping mascot with radial glow and confetti burst */}
            <div className="relative flex items-center justify-center">
              <motion.span
                aria-hidden="true"
                className="pointer-events-none absolute size-44 rounded-full bg-radial from-primary/45 via-cyan-400/20 to-transparent"
                initial={reduced ? { opacity: 0.3 } : { opacity: 0, scale: 0.45 }}
                animate={reduced ? { opacity: 0.4 } : { opacity: [0, 0.95, 0.45], scale: [0.45, 1.25, 1.02] }}
                transition={{ duration: 0.85, ease: BRIXELL_EASE }}
              />

              {!reduced &&
                SPARKS.map((spark, i) => (
                  <motion.span
                    key={i}
                    aria-hidden="true"
                    className={`pointer-events-none absolute rounded-full ${spark.color} ${spark.size}`}
                    initial={{ x: 0, y: 0, scale: 0, opacity: 0 }}
                    animate={{ x: spark.x, y: spark.y, scale: [0, 1.35, 0.2], opacity: [0, 1, 0] }}
                    transition={{ delay: 0.08 + i * 0.025, duration: 0.78, ease: BRIXELL_EASE }}
                  />
                ))}

              <motion.img
                src={brixMascot}
                alt=""
                draggable={false}
                className="relative z-10 size-36 object-contain drop-shadow-[0_18px_32px_rgba(37,99,235,0.45)]"
                initial={reduced ? { opacity: 1 } : { y: 58, scale: 0.55, rotate: 0 }}
                animate={
                  reduced
                    ? { opacity: 1 }
                    : {
                        y: [58, -38, 6, -24, 0],
                        rotate: [0, -12, 10, -7, 0],
                        scaleX: [0.7, 1.08, 0.94, 1.04, 1],
                        scaleY: [0.55, 1.18, 0.9, 1.08, 1],
                      }
                }
                exit={reduced ? { opacity: 0 } : { scale: 0.7, y: 24, opacity: 0, transition: { duration: 0.22 } }}
                transition={{ duration: 0.86, ease: BRIXELL_EASE }}
              />
            </div>

            {/* Imported model subtitle pill */}
            <motion.div
              initial={reduced ? { opacity: 0 } : { opacity: 0, y: 12, scale: 0.94 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              transition={{ delay: 0.16, duration: 0.3, ease: BRIXELL_EASE }}
              className="glass relative mt-1 overflow-hidden rounded-full px-5 py-1.5 text-center shadow-pop"
            >
              <SplashSheen delay={0.16} className="opacity-70" />
              <p className="text-xs font-medium text-muted-foreground">
                {event.title ? `${t.assistant.addedToPlate} · ${event.title}` : t.assistant.addedToPlate}
              </p>
            </motion.div>
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
