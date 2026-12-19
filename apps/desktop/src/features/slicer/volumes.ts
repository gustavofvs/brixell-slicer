import type { VolumeKind } from "./state";

/** Colors of the attached volumes on the plate and in the lists, as in Orca. */
export const VOLUME_COLORS: Record<VolumeKind, string> = {
  part: "#9aa4b2",
  negative: "#5c6370",
  modifier: "#f2c94c",
  supportBlocker: "#eb5757",
  supportEnforcer: "#27ae60",
};
