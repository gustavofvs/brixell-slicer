import type { MetadataRoute } from "next";
import nav from "@/generated/nav.json";
import printers from "@/generated/printers.json";
import { docsOf } from "@/views/Docs";
import { both, ROUTES, SITE_URL, type Page } from "@/lib/site";

export default function sitemap(): MetadataRoute.Sitemap {
  const pairs = [
    ...(Object.keys(ROUTES) as Page[]).map((p) => both(p)),
    ...printers.map((p) => both("printers", `/${p.slug}`)),
    ...(["guides", "compare"] as const).flatMap((kind) => nav[kind].filter((n) => n.pt !== "index").map((n) => ({ pt: `${ROUTES[kind].pt}/${n.pt}`, en: `${ROUTES[kind].en}/${n.en}` }))),
    ...nav.docs.map((d) => ({ pt: `/docs/${d.pt}`, en: d.en ? `/en/docs/${d.en}` : null })),
  ];
  const alone = docsOf("en").filter((d) => !nav.docs.some((n) => n.en === d.slug));
  return [
    ...pairs.flatMap(({ pt, en }) => {
      const languages = { "pt-BR": SITE_URL + pt, ...(en && { en: SITE_URL + en }) };
      return [pt, en].filter((p) => p !== null).map((path) => ({ url: SITE_URL + path, alternates: { languages } }));
    }),
    ...alone.map((d) => ({ url: `${SITE_URL}/en/docs/${d.slug}` })),
  ];
}
