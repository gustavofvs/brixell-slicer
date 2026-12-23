import type { Metadata, Viewport } from "next";
import { LOCALE, PRODUCT, SITE_URL, type Lang } from "./site";

/** Title, description, language versions and preview of one page. */
export function pageMeta(lang: Lang, paths: Partial<Record<Lang, string>>, title: string, description: string): Metadata {
  const url = `${SITE_URL}${paths[lang] ?? ""}`;
  const languages: Record<string, string> = {};
  if (paths.pt) languages["pt-BR"] = `${SITE_URL}${paths.pt}`;
  if (paths.en) languages["en"] = `${SITE_URL}${paths.en}`;
  languages["x-default"] = `${SITE_URL}${paths.en ?? paths.pt}`;
  const image = { url: `${SITE_URL}/og.jpg`, width: 1200, height: 630, alt: PRODUCT.name };
  return {
    metadataBase: new URL(SITE_URL),
    title,
    description,
    alternates: { canonical: url, languages },
    openGraph: { title, description, url, siteName: PRODUCT.name, locale: LOCALE[lang].replace("-", "_"), type: "website", images: [image] },
    twitter: { card: "summary_large_image", title, description, images: [image.url] },
  };
}

export const viewport: Viewport = { themeColor: "#011627", colorScheme: "light" };
