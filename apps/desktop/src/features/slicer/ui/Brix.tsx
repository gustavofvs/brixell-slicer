import { motion } from "motion/react";
import brixMascot from "@/assets/brand/brix-mascot.webp";

/** Brix, the Brixell assistant: original 3D print-head cube mascot with lively GPU-only motion. */
export function BrixFace({ size = 56, busy = false }: { size?: number; busy?: boolean }) {
  return (
    <motion.span
      aria-hidden="true"
      whileHover={{ scale: 1.09, rotate: -4 }}
      whileTap={{ scale: 0.92, rotate: 4 }}
      transition={{ type: "spring", stiffness: 420, damping: 20 }}
      className="relative inline-flex shrink-0 items-center justify-center select-none"
      style={{ width: size, height: size }}
    >
      {/* Static ambient cobalt/cyan radial glow (no blur filter cost) */}
      <span
        className={`pointer-events-none absolute inset-0 rounded-full bg-radial from-primary/35 via-cyan-400/15 to-transparent transition-opacity duration-300 ${busy ? "opacity-85" : "opacity-45"}`}
      />

      {/* Rising filament sparks above the brass nozzle while slicing or printing */}
      {busy && (
        <>
          <motion.span
            className="pointer-events-none absolute top-[6%] left-[44%] size-1.5 rounded-full bg-cyan-300 shadow-[0_0_6px_#5eead4]"
            animate={{ y: [2, -10], x: [0, -3], opacity: [0, 1, 0], scale: [0.6, 1.1, 0.4] }}
            transition={{ duration: 0.95, repeat: Infinity, ease: "easeOut" }}
          />
          <motion.span
            className="pointer-events-none absolute top-[8%] right-[42%] size-1 rounded-full bg-sky-300 shadow-[0_0_5px_#7dd3fc]"
            animate={{ y: [2, -12], x: [0, 4], opacity: [0, 0.95, 0], scale: [0.5, 1, 0.3] }}
            transition={{ duration: 1.05, delay: 0.42, repeat: Infinity, ease: "easeOut" }}
          />
        </>
      )}

      {/* Floating 3D mascot (pure CSS keyframes) */}
      <img
        src={brixMascot}
        alt=""
        draggable={false}
        className={`relative z-10 h-full w-full object-contain drop-shadow-[0_4px_10px_rgba(37,99,235,0.24)] ${busy ? "brix-float-busy" : "brix-float"}`}
      />
    </motion.span>
  );
}
