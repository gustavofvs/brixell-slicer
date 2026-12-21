/**
 * Shared Brixell fluid motion language matching Splash.tsx.
 * Strictly GPU-composited (transform + opacity only, zero idle loops, zero blur animations).
 */

export const BRIXELL_EASE = [0.23, 1, 0.32, 1] as const;
export const BRIXELL_SWEEP = [0.77, 0, 0.175, 1] as const;
export const TAB_SPRING = { type: "spring", stiffness: 520, damping: 36, mass: 0.65 } as const;

export const screenTransition = {
  initial: { opacity: 0, y: 10, scale: 0.992 },
  animate: { opacity: 1, y: 0, scale: 1 },
  exit: { opacity: 0, y: -6, scale: 0.996, transition: { duration: 0.14, ease: BRIXELL_EASE } },
  transition: { duration: 0.28, ease: BRIXELL_EASE },
} as const;

export const tabPanelTransition = {
  initial: { opacity: 0, y: 8, scale: 0.992 },
  animate: { opacity: 1, y: 0, scale: 1 },
  transition: { duration: 0.26, ease: BRIXELL_EASE },
} as const;

export const panelUnveil = {
  initial: { opacity: 0, y: -8, scale: 0.95 },
  animate: { opacity: 1, y: 0, scale: 1 },
  transition: { duration: 0.32, ease: BRIXELL_EASE },
} as const;

export function staggerRise(index: number, baseDelay = 0) {
  return {
    initial: { opacity: 0, y: 10, scale: 0.985 },
    animate: { opacity: 1, y: 0, scale: 1 },
    transition: { delay: baseDelay + index * 0.042, duration: 0.32, ease: BRIXELL_EASE },
  } as const;
}
