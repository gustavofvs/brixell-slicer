import { motion } from "motion/react";
import brixMascot from "@/assets/brand/brix-mascot.webp";

/** Brix, the Brixell assistant: clean 3D mascot with calm, fluid GPU-only motion. */
export function BrixFace({ size = 56, busy = false }: { size?: number; busy?: boolean }) {
  return (
    <motion.span
      aria-hidden="true"
      whileHover={{ scale: 1.07, rotate: -4 }}
      whileTap={{ scale: 0.93, rotate: 4 }}
      transition={{ type: "spring", stiffness: 420, damping: 22 }}
      className="relative inline-flex shrink-0 items-center justify-center select-none"
      style={{ width: size, height: size }}
    >
      {/* Subtle activity dots while slicing or printing (no neon glow) */}
      {busy && (
        <>
          <motion.span
            className="pointer-events-none absolute top-[6%] left-[44%] size-1.5 rounded-full bg-foreground/55"
            animate={{ y: [2, -10], x: [0, -3], opacity: [0, 0.85, 0], scale: [0.6, 1, 0.4] }}
            transition={{ duration: 0.95, repeat: Infinity, ease: "easeOut" }}
          />
          <motion.span
            className="pointer-events-none absolute top-[8%] right-[42%] size-1 rounded-full bg-foreground/40"
            animate={{ y: [2, -12], x: [0, 4], opacity: [0, 0.75, 0], scale: [0.5, 1, 0.3] }}
            transition={{ duration: 1.05, delay: 0.42, repeat: Infinity, ease: "easeOut" }}
          />
        </>
      )}

      {/* Floating 3D mascot with quiet neutral shadow */}
      <img
        src={brixMascot}
        alt=""
        draggable={false}
        className={`relative z-10 h-full w-full object-contain drop-shadow-[0_4px_10px_rgba(0,0,0,0.2)] ${busy ? "brix-float-busy" : "brix-float"}`}
      />
    </motion.span>
  );
}
