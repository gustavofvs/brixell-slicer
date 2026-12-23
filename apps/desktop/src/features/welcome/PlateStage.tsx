import { motion, useReducedMotion } from "motion/react";
import { t } from "@/i18n/pt-BR";
import { formatNumber } from "@/lib/format";
import { BRIXELL_EASE } from "@/lib/motion";
import type { BrixGesture } from "../slicer/brixMotion";
import { BrixFace } from "../slicer/ui/Brix";

/** Screen pixels per mm of plate: the largest bed (420 mm) still fits, and sizes compare at a glance. */
const PX_PER_MM = 1.22;
const TILT = 57;
const LETTER_LAYERS = 7;
const BRIX = 232;

interface Props {
  bed: [number, number];
  /** Printed on the front edge of the sheet. */
  label: string;
  /** Printed on the plate as it is typed. */
  name: string;
  gesture: BrixGesture;
}

/**
 * Brix on the build plate of the chosen printer, to scale: picking another printer
 * grows or shrinks the plate under him, and the person's name prints in front of him.
 */
export function PlateStage({ bed, label, name, gesture }: Props) {
  const reduced = Boolean(useReducedMotion());
  const w = Math.min(bed[0], 430) * PX_PER_MM;
  const d = Math.min(bed[1], 430) * PX_PER_MM;
  const cell = 10 * PX_PER_MM;
  const spring = reduced ? { duration: 0 } : ({ type: "spring", duration: 0.7, bounce: 0.18 } as const);
  const letters = [...name];
  const letterSize = Math.min(58, (w * 0.86) / Math.max(letters.length * 0.68, 1));

  return (
    <div aria-hidden="true" className="relative flex h-[440px] w-full items-end justify-center [perspective:1100px]">
      <motion.div
        initial={false}
        animate={{ width: w, height: d }}
        transition={spring}
        className="relative shrink-0 rounded-[10px] [transform-style:preserve-3d]"
        style={{
          rotateX: TILT,
          transformOrigin: "50% 100%",
          backgroundColor: "#33353b",
          backgroundImage:
            "radial-gradient(90% 70% at 50% 20%, rgb(255 255 255 / 0.16), transparent 70%), linear-gradient(rgb(255 255 255 / 0.07) 1px, transparent 1px), linear-gradient(90deg, rgb(255 255 255 / 0.07) 1px, transparent 1px)",
          backgroundSize: `100% 100%, ${cell}px ${cell}px, ${cell}px ${cell}px`,
          boxShadow: "0 9px 0 #1d1e22, 0 60px 70px -20px rgb(0 0 0 / 0.55)",
        }}
      >
        <span className="absolute inset-x-4 bottom-2.5 flex items-baseline justify-between gap-3 text-[13px] font-medium text-white/80 tabular-nums">
          <span className="truncate">{label}</span>
          <span className="shrink-0">{t.lesson.plateSize(formatNumber(bed[0]), formatNumber(bed[1]))}</span>
        </span>

        <span className="absolute inset-x-0 bottom-[17%] flex justify-center [transform-style:preserve-3d]" style={{ fontSize: letterSize }}>
          {letters.map((ch, i) => (
            <motion.span
              key={`${i}-${ch}`}
              initial={reduced ? false : { opacity: 0, scaleZ: 0.05 }}
              animate={{ opacity: 1, scaleZ: 1 }}
              transition={{ duration: 0.35, ease: BRIXELL_EASE }}
              className="relative font-bold whitespace-pre [transform-style:preserve-3d]"
            >
              {Array.from({ length: LETTER_LAYERS }, (_, z) => (
                <span
                  key={z}
                  className={z === 0 ? "block" : "absolute inset-0"}
                  style={{ transform: `translateZ(${z * 1.6}px)`, color: z === LETTER_LAYERS - 1 ? "#6ea0ff" : "#1f4fc4" }}
                >
                  {ch}
                </span>
              ))}
            </motion.span>
          ))}
        </span>
      </motion.div>

      <motion.div
        className="absolute"
        initial={reduced ? false : { opacity: 0, y: -(d * 0.3) - 60 }}
        animate={{ opacity: 1, y: -(d * 0.3) }}
        transition={spring}
        style={{ bottom: 0 }}
      >
        <span className="absolute inset-x-[18%] bottom-1 h-6 rounded-[50%] bg-black/45 blur-md" />
        <BrixFace size={BRIX} live interactive gesture={gesture} />
      </motion.div>
    </div>
  );
}
