/** Tells when the 3D plate has compiled what it draws. Apart from the plate, which loads later. */
let warm = false;
const waiting = new Set<() => void>();

export function plateIsWarm(): void {
  warm = true;
  for (const f of waiting) f();
  waiting.clear();
}

/** Calls `then` once the plate is ready; returns how to give up on it. */
export function whenPlateWarm(then: () => void): () => void {
  if (warm) then();
  else waiting.add(then);
  return () => void waiting.delete(then);
}
