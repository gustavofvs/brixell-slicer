import { motion, useReducedMotion } from "motion/react";
import type * as React from "react";
import { useEffects } from "@/lib/effects";
import { BRIXELL_EASE } from "@/lib/motion";

/** Comes into focus once, like a lens settling: blur, a short rise and a fade. */
export function Reveal({ delay = 0, className, children }: { delay?: number; className?: string; children: React.ReactNode }) {
  const reduced = useReducedMotion();
  const { level } = useEffects();
  if (reduced) return <div className={className}>{children}</div>;
  const soft = level === "full";
  return (
    <motion.div
      className={className}
      initial={{ opacity: 0, y: 14, ...(soft && { filter: "blur(10px)" }) }}
      animate={{ opacity: 1, y: 0, ...(soft && { filter: "blur(0px)", transitionEnd: { filter: "none" } }) }}
      transition={{ duration: 0.6, delay, ease: BRIXELL_EASE }}
    >
      {children}
    </motion.div>
  );
}

/** A headline whose words come into focus one after the other. */
export function RevealWords({ text, delay = 0 }: { text: string; delay?: number }) {
  const words = text.split(" ");
  return (
    <>
      <span className="sr-only">{text}</span>
      <span aria-hidden="true">
        {words.map((word, i) => (
          <span key={`${i}-${word}`}>
            <Word delay={delay + i * 0.06}>{word}</Word>
            {i < words.length - 1 && " "}
          </span>
        ))}
      </span>
    </>
  );
}

function Word({ delay, children }: { delay: number; children: string }) {
  const reduced = useReducedMotion();
  const { level } = useEffects();
  if (reduced) return <>{children}</>;
  const soft = level === "full";
  return (
    <motion.span
      className="inline-block"
      initial={{ opacity: 0, y: "0.35em", ...(soft && { filter: "blur(12px)" }) }}
      animate={{ opacity: 1, y: 0, ...(soft && { filter: "blur(0px)", transitionEnd: { filter: "none" } }) }}
      transition={{ duration: 0.7, delay, ease: BRIXELL_EASE }}
    >
      {children}
    </motion.span>
  );
}
