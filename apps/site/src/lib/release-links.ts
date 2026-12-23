import { REPO } from "./site";

export type System = "mac" | "windows" | "linux" | "linux-deb";

export interface Release {
  version: string;
  date: string | null;
}

const file = (system: System, v: string) =>
  ({
    mac: `Brixell.Slicer_${v}_universal.dmg`,
    windows: `Brixell.Slicer_${v}_x64-setup.exe`,
    linux: `Brixell.Slicer_${v}_amd64.AppImage`,
    "linux-deb": `Brixell.Slicer_${v}_amd64.deb`,
  })[system];

/** The installer itself, or the page with all of them when the version is unknown. */
export function installer(system: System, release: Release | null): string {
  return release ? `${REPO}/releases/download/v${release.version}/${file(system, release.version)}` : `${REPO}/releases/latest`;
}
