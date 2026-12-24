import { PRODUCT } from "@app/config/product";

export { PRODUCT };
export const REPO = "https://github.com/gustavofvs/brixell-slicer";
/** Where the site is. Set NEXT_PUBLIC_SITE_URL when it gets a domain of its own. */
export const SITE_URL = (process.env.NEXT_PUBLIC_SITE_URL || "https://brixell.vercel.app").replace(/\/$/, "");

export type Lang = "pt" | "en";

/** Each page has its address in each language; both must exist. */
export const ROUTES = {
  home: { pt: "/", en: "/en" },
  download: { pt: "/baixar", en: "/en/download" },
  videos: { pt: "/videos", en: "/en/videos" },
  printers: { pt: "/impressoras", en: "/en/printers" },
  community: { pt: "/comunidade", en: "/en/community" },
  guides: { pt: "/guias", en: "/en/guides" },
  compare: { pt: "/comparar", en: "/en/compare" },
  calculator: { pt: "/calculadora", en: "/en/calculator" },
  docs: { pt: "/docs", en: "/en/docs" },
  releases: { pt: "/novidades", en: "/en/releases" },
  plans: { pt: "/planos", en: "/en/roadmap" },
  erp: { pt: "/erp", en: "/en/erp" },
  account: { pt: "/conta", en: "/en/account" },
  privacy: { pt: "/privacidade", en: "/en/privacy" },
} as const satisfies Record<string, Record<Lang, string>>;
export type Page = keyof typeof ROUTES;

export const LOCALE = { pt: "pt-BR", en: "en" } as const;

/** Addresses of a page (and of what is under it) in both languages, for the language switch and for search engines. */
export const both = (page: Page, under = "") => ({ pt: `${ROUTES[page].pt}${under}`, en: `${ROUTES[page].en}${under}` });
export const photo = (slug: string) => `/app/printers/${slug}.webp`;
