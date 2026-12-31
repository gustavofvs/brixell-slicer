import type * as React from "react";
import cloud0Dark from "@/assets/world/cloud0-dark.webp";
import cloud0Light from "@/assets/world/cloud0-light.webp";
import cloud1Dark from "@/assets/world/cloud1-dark.webp";
import cloud1Light from "@/assets/world/cloud1-light.webp";
import farDark from "@/assets/world/far-dark.webp";
import farLight from "@/assets/world/far-light.webp";
import nearDark from "@/assets/world/near-dark.webp";
import nearLight from "@/assets/world/near-light.webp";
import skyDark from "@/assets/world/sky-dark.webp";
import skyLight from "@/assets/world/sky-light.webp";
import stagesDark from "@/assets/world/tower-stages-dark.webp";
import stagesLight from "@/assets/world/tower-stages-light.webp";
import towerDark from "@/assets/world/tower-dark.webp";
import towerLight from "@/assets/world/tower-light.webp";

/** The pictures of the printed world, by day and by night. Used by the start screen and the update window. */
export const ART = {
  light: { sky: skyLight, far: farLight, near: nearLight, tower: towerLight, stages: stagesLight, clouds: [cloud0Light, cloud1Light] },
  dark: { sky: skyDark, far: farDark, near: nearDark, tower: towerDark, stages: stagesDark, clouds: [cloud0Dark, cloud1Dark] },
} as const;

/** Left, top, width and height of each picture, in percent of the frame. */
const box = (left: number, top: number, width: number, height: number): React.CSSProperties => ({
  left: `${left}%`,
  top: `${top}%`,
  width: `${width}%`,
  height: `${height}%`,
});
export const PLACE = {
  far: box(0, 27.1875, 100, 72.8125),
  near: box(0, 45, 100, 55),
  tower: box(59.0625, 16.5625, 15, 58.125),
  clouds: [box(37.5, 13, 13.1, 9.25), box(77, 10, 18.125, 11.25)],
} as const;
