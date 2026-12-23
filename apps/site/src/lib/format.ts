import { LOCALE, type Lang } from "./site";

/** Picks the text of the page's language: `const t = say(lang); t("Baixar", "Download")`. */
export const say =
  (lang: Lang) =>
  <T>(pt: T, en: T): T =>
    lang === "pt" ? pt : en;

export function duration(seconds: number): string {
  const minutes = Math.max(1, Math.round(seconds / 60));
  const h = Math.floor(minutes / 60);
  return h ? `${h} h ${String(minutes % 60).padStart(2, "0")} min` : `${minutes} min`;
}
export const number = (lang: Lang, value: number, digits = 0) => value.toLocaleString(LOCALE[lang], { minimumFractionDigits: digits, maximumFractionDigits: digits });
export const day = (lang: Lang, iso: string) => new Date(iso).toLocaleDateString(LOCALE[lang], { day: "numeric", month: "long", year: "numeric", timeZone: "America/Sao_Paulo" });
