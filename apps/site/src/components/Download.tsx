"use client";

import { ArrowDownToLine } from "lucide-react";
import { useSyncExternalStore } from "react";
import { say } from "@/lib/format";
import { installer, type Release, type System } from "@/lib/release-links";
import { ROUTES, type Lang } from "@/lib/site";
import { OsLogo } from "./OsLogo";

const NAMES = { mac: "Mac", windows: "Windows", linux: "Linux", "linux-deb": "Linux" } as const;

function detect(): System | "phone" | null {
  const ua = navigator.userAgent;
  if (/Android|iPhone|iPad/.test(ua) || (/Mac/.test(ua) && navigator.maxTouchPoints > 1)) return "phone";
  if (/Windows/.test(ua)) return "windows";
  if (/Mac/.test(ua)) return "mac";
  return /Linux|X11/.test(ua) ? "linux" : null;
}
const never = () => () => {};
export const useSystem = () => useSyncExternalStore(never, detect, () => null);

/** Downloads the right file for the visitor's system; on a phone, or without scripts, shows them all. */
export function DownloadButton({ lang, release }: { lang: Lang; release: Release | null }) {
  const t = say(lang);
  const system = useSystem();
  const direct = system && system !== "phone";
  return (
    <a className="button big" href={direct && release ? installer(system, release) : ROUTES.download[lang]} onClick={() => dispatchEvent(new CustomEvent("brix", { detail: "cheer" }))}>
      {direct ? <OsLogo system={system} /> : <ArrowDownToLine aria-hidden="true" />}
      {direct ? t(`Baixar para ${NAMES[system]}`, `Download for ${NAMES[system]}`) : t("Baixar grátis", "Download free")}
    </a>
  );
}
