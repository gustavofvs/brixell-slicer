/** Pictures of the lighthouse, from its first layers to the top. */
export const STAGES = 12;

/** Which one a print stands at. The finished tower is kept for the finished print. */
export function towerStage(progress: number): number {
  return Math.min(STAGES - 1, Math.max(1, Math.ceil((progress / 100) * STAGES)));
}
