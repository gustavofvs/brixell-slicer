import type { PointerEvent } from "react";

/**
 * A card that leans towards the pointer and catches the light. Only CSS variables
 * change, so nothing re-renders; styles.css ignores them in light mode and reduced motion.
 */
function move(e: PointerEvent<HTMLElement>) {
  if (e.pointerType === "touch") return;
  const box = e.currentTarget.getBoundingClientRect();
  const x = (e.clientX - box.left) / box.width;
  const y = (e.clientY - box.top) / box.height;
  const style = e.currentTarget.style;
  style.setProperty("--tilt-x", `${((0.5 - y) * 9).toFixed(2)}deg`);
  style.setProperty("--tilt-y", `${((x - 0.5) * 9).toFixed(2)}deg`);
  style.setProperty("--light-x", `${(x * 100).toFixed(1)}%`);
  style.setProperty("--light-y", `${(y * 100).toFixed(1)}%`);
}

function leave(e: PointerEvent<HTMLElement>) {
  const style = e.currentTarget.style;
  for (const name of ["--tilt-x", "--tilt-y", "--light-x", "--light-y"]) style.removeProperty(name);
}

export const tiltHandlers = { onPointerMove: move, onPointerLeave: leave };
