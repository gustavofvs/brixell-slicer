/**
 * Shared Brixell fluid motion language matching Splash.tsx.
 * Strictly GPU-composited (transform + opacity only, zero idle loops, zero blur animations).
 */

export const BRIXELL_EASE = [0.22, 1, 0.36, 1] as const;
export const BRIXELL_SWEEP = [0.77, 0, 0.175, 1] as const;
export const APPLE_SPRING = { type: "spring", stiffness: 420, damping: 32, mass: 0.65 } as const;
export const TAB_SPRING = { type: "spring", stiffness: 400, damping: 32, mass: 0.7 } as const;

export const screenTransition = {
  initial: { opacity: 0, y: 10 },
  animate: { opacity: 1, y: 0 },
  exit: { opacity: 0, y: -6, transition: { duration: 0.14, ease: BRIXELL_EASE } },
  transition: { duration: 0.24, ease: BRIXELL_EASE },
} as const;

export const tabPanelTransition = {
  initial: { opacity: 0, y: 6 },
  animate: { opacity: 1, y: 0 },
  transition: { duration: 0.2, ease: BRIXELL_EASE },
} as const;

export const panelUnveil = {
  initial: { opacity: 0, y: -6, scale: 0.96 },
  animate: { opacity: 1, y: 0, scale: 1 },
  transition: APPLE_SPRING,
} as const;

export function staggerRise(index: number, baseDelay = 0) {
  return {
    initial: { opacity: 0, y: 10, scale: 0.985 },
    animate: { opacity: 1, y: 0, scale: 1 },
    transition: { delay: baseDelay + index * 0.042, duration: 0.32, ease: BRIXELL_EASE },
  } as const;
}
