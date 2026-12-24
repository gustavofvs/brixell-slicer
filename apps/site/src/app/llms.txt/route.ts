import { articlesOf, type Kind } from "@/views/Articles";
import { docsOf } from "@/views/Docs";
import { ROUTES, SITE_URL } from "@/lib/site";

export const dynamic = "force-static";

/** What the site has, for assistants that read it (llmstxt.org). */
export function GET() {
  const list = (lang: "pt" | "en") => docsOf(lang).map((d) => `- [${d.title}](${SITE_URL}${ROUTES.docs[lang]}/${d.slug}): ${d.description}`);
  const articles = (kind: Kind, lang: "pt" | "en") => articlesOf(kind, lang).map((a) => `- [${a.title}](${SITE_URL}${ROUTES[kind][lang]}${a.slug === "index" ? "" : `/${a.slug}`}): ${a.description}`);
  const text = `# Brixell Slicer

> Free, open source 3D printing slicer for macOS, Windows and Linux, with its own engine written in Rust. It supports every Bambu Lab and Anycubic filament (FDM) printer. The app is in Brazilian Portuguese. Made in Brazil by Gustavo Fernandes. License: AGPL-3.0.

- [Download](${SITE_URL}/en/download)
- [Printers](${SITE_URL}/en/printers)
- [Source code](https://github.com/gustavofvs/brixell-slicer)

- [Roadmap: what version 0.5 will bring](${SITE_URL}/en/roadmap)
- [3D print price calculator](${SITE_URL}/en/calculator)

## Limits

- The app's screens are only in Brazilian Portuguese.
- Bambu Lab and Anycubic FDM printers only. No resin.
- Bambu Lab printers receive files through Bambu Connect. Anycubic ones through the Anycubic Cloud or a memory card, not over the local network.

## Comparisons with other slicers

${articles("compare", "en").join("\n")}
${articles("compare", "pt").join("\n")}

## 3D printing guides (English)

${articles("guides", "en").join("\n")}

## Guias de impressão 3D (português)

${articles("guides", "pt").join("\n")}

## Documentation (English)

${list("en").join("\n")}

## Documentação (português)

${list("pt").join("\n")}
`;
  return new Response(text, { headers: { "Content-Type": "text/plain; charset=utf-8" } });
}
