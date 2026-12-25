import { Box, FileCode, FolderOpen, Globe, PenLine, Printer, Router, Settings2, Waypoints, type Icon } from "@/components/icons";
import { t } from "@/i18n";
import type { Installed, Manifest } from "../types";

export interface GrantText {
  id: string;
  icon: Icon;
  title: string;
  detail: string;
}

const ICONS: Record<string, Icon> = {
  "plate.read": Box,
  "plate.edit": PenLine,
  "settings.edit": Settings2,
  toolpaths: Waypoints,
  gcode: FileCode,
  files: FolderOpen,
  printer: Printer,
  "net:device": Router,
};

/** What a plugin asks for, in words of who prints. */
export function grantTexts(grants: string[]): GrantText[] {
  const texts = t.plugins.grants as Record<string, { title: string; detail: string }>;
  return grants.map((id) => {
    const site = id.startsWith("net:") && id !== "net:device" ? id.slice(4) : null;
    if (site) return { id, icon: Globe, title: t.plugins.grantSite(site), detail: t.plugins.grantSiteDetail };
    const known = texts[id];
    return { id, icon: ICONS[id] ?? Settings2, title: known?.title ?? id, detail: known?.detail ?? "" };
  });
}

/** It can see the person's work and also talk to a site: the pair that lets a design leave the computer. */
export function canLeak(grants: string[]): string[] {
  const sees = grants.some((g) => g === "plate.read" || g === "gcode" || g === "files" || g === "toolpaths");
  return sees ? grants.filter((g) => g.startsWith("net:") && g !== "net:device").map((g) => g.slice(4)) : [];
}

export const KINDS = ["printMode", "command", "panel", "importer", "hook", "printer"] as const;
export type Kind = (typeof KINDS)[number];

/** What it brings to the app, for the labels and filters. */
export function kindsOf({ contributes: c }: Manifest): Kind[] {
  const has: Record<Kind, boolean> = {
    printMode: c.printModes.length > 0,
    command: c.commands.length > 0,
    panel: c.panels.length > 0,
    importer: c.importers.length > 0,
    // `afterSlice` only listens.
    hook: c.hooks.some((h) => h !== "afterSlice"),
    printer: c.printer !== undefined,
  };
  return KINDS.filter((k) => has[k]);
}

/** One of our examples that changes what is printed: people should know nobody printed with it yet. */
export function notPrintedYet(p: Installed): boolean {
  return p.example && kindsOf(p.manifest).some((k) => k === "printMode" || k === "command" || k === "hook");
}

/** Required settings still empty; secrets count only when `secrets` tells which are saved. */
export function emptySettings(p: Installed, secrets?: string[]): string[] {
  return p.manifest.settings
    .filter((s) => s.required && (s.type === "secret" ? secrets && !secrets.includes(s.key) : (p.settings[s.key] ?? s.default ?? "") === ""))
    .map((s) => s.label);
}
