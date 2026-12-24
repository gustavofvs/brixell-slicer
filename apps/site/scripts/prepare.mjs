// Gathers what the site shows from where it already lives, so nothing is kept twice: the app's own
// pictures and 3D model, the printer list, the release notes and the documentation pages.
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { brotliDecompressSync } from "node:zlib";
import { Marked } from "marked";

const site = join(dirname(fileURLToPath(import.meta.url)), "..");
const repo = join(site, "../..");
const assets = join(repo, "apps/desktop/src/assets");
const read = (path) => readFileSync(path, "utf8");

const out = join(site, "public/app");
rmSync(out, { recursive: true, force: true });
mkdirSync(join(out, "printers"), { recursive: true });
cpSync(join(assets, "brand/brix.glb"), join(out, "brix.glb"));
cpSync(join(assets, "brand/brix-mascot.webp"), join(out, "brix.webp"));
cpSync(join(repo, "crates/mesh/data/brix.3mf"), join(out, "brix.3mf"));
cpSync(join(repo, "crates/mesh/data/brix-colors.3mf"), join(out, "brix-colors.3mf"));
// The app shows these photos small; the site has larger copies, made by scripts/photos.py.
cpSync(join(site, "photos"), join(out, "printers"), { recursive: true });
cpSync(join(assets, "printers/kobra-4.webp"), join(out, "printers/anycubic-kobra-4.webp"));

// The engine and the print of the home page (engine/build.sh makes both). The host compresses the first again.
writeFileSync(join(out, "engine.wasm"), brotliDecompressSync(readFileSync(join(site, "engine/brixell.wasm.br"))));
cpSync(join(site, "src/content/brix.print.gz"), join(out, "brix.print"));

const generated = join(site, "src/generated");
mkdirSync(generated, { recursive: true });
const save = (name, data) => writeFileSync(join(generated, name), JSON.stringify(data));

/* Printers: the tables of docs/printers.md, which a person keeps in step with the presets. */
const slugOf = (vendor, model) => `${vendor} ${model}`.toLowerCase().replace(/[^a-z0-9]+/g, "-");
/* What the presets of each printer say for its 0.4 mm nozzle: layer heights, materials and temperatures. */
const presets = {};
for (const folder of ["bambu-lab", "anycubic"]) {
  const load = (kind) => {
    const all = JSON.parse(read(join(repo, "resources/profiles", folder, `${kind}.json`)));
    const byName = new Map(all.map((p) => [p.name, p]));
    const get = (p, key) => (!p ? undefined : (p[key] ?? get(byName.get(p.inherits), key)));
    return { all: all.filter((p) => p.instantiation === "true"), get };
  };
  const [machine, process, filament] = ["machine", "process", "filament"].map(load);
  for (const m of machine.all.filter((m) => m.name.endsWith(" 0.4 nozzle"))) {
    const of = ({ all, get }) => all.filter((p) => get(p, "compatible_printers")?.includes(m.name)).map((p) => (key) => (key === "name" ? p.name : get(p, key)));
    presets[m.name.replace(/ 0\.4 nozzle$/, "").toLowerCase().replace(/[^a-z0-9]+/g, "-")] = summary(of(process), of(filament));
  }
}
{
  const folder = join(repo, "resources/profiles/anycubic-kobra-4");
  const of = (kind) => readdirSync(join(folder, kind)).map((f) => JSON.parse(read(join(folder, kind, f)))).map((p) => (key) => p[key]);
  presets["anycubic-kobra-4"] = summary(of("process"), of("filament"));
}
function summary(process, filament) {
  const first = (v) => Number(Array.isArray(v) ? v[0] : v);
  const kinds = [...new Set(filament.map((f) => [f("filament_type")].flat()[0]).filter(Boolean))].sort();
  const temps = ["PLA", "PETG", "TPU", "ABS", "ASA"].flatMap((material) => {
    // The plain filament of the maker, or else the generic one.
    const plain = (brand) => filament.find((f) => f("name") === `${brand} ${material}` || f("name").startsWith(`${brand} ${material} @`));
    const f = plain("Anycubic") ?? plain("Generic");
    const nozzle = f && first(f("nozzle_temperature"));
    // A few presets of the maker have ABS and ASA at the temperature of PLA; they are left out here.
    if (!nozzle || (material.startsWith("A") && nozzle < 230)) return [];
    return [{ material, nozzle, bed: first(f("hot_plate_temp")) }];
  });
  return { heights: [...new Set(process.map((p) => first(p("layer_height"))))].sort((a, b) => a - b), filaments: filament.length, kinds, temps };
}

const printers = [];
let vendor = null;
for (const line of read(join(repo, "docs/printers.md")).split("\n")) {
  if (line.startsWith("## ")) vendor = ["Bambu Lab", "Anycubic"].find((v) => line === `## ${v}`) ?? null;
  const cells = line.split("|").map((c) => c.trim());
  const size = cells[2]?.match(/^(\d+) × (\d+) × (\d+)$/);
  if (!vendor || !size) continue;
  const slug = slugOf(vendor, cells[1]);
  if (!existsSync(join(out, "printers", `${slug}.webp`))) throw new Error(`No photo for ${slug}`);
  printers.push({
    slug,
    vendor,
    model: cells[1],
    bed: size.slice(1).map(Number),
    nozzles: cells[3].split(", "),
    changer: cells[4] === "none" ? null : cells[4],
    ...(presets[slug] ?? { heights: [], filaments: 0, kinds: [], temps: [] }),
    sends: vendor === "Bambu Lab" ? "connect" : cells[5] === "Anycubic Cloud" ? "cloud" : "file",
  });
}
if (printers.length < 30) throw new Error(`Only ${printers.length} printers read from docs/printers.md`);
save("printers.json", printers);

/* Markdown to HTML, with an id on every heading. */
const anchor = (text) =>
  text
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/<[^>]+>|&[a-z#0-9]+;/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
const plain = (html) =>
  html
    .replace(/<[^>]+>/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/\s+/g, " ")
    .trim();

function render(markdown, link = (href) => href) {
  const headings = [];
  const seen = new Map();
  const marked = new Marked({
    renderer: {
      heading({ tokens, depth }) {
        const html = this.parser.parseInline(tokens);
        const base = anchor(html) || "s";
        const n = seen.get(base) ?? 0;
        seen.set(base, n + 1);
        const id = n ? `${base}-${n}` : base;
        if (depth === 2 || depth === 3) headings.push({ id, text: plain(html), depth });
        return `<h${depth} id="${id}">${html}</h${depth}>\n`;
      },
      link({ href, tokens }) {
        const to = link(href);
        const external = /^https?:/.test(to);
        return `<a href="${to.replace(/"/g, "&quot;")}"${external ? ' rel="noopener"' : ""}>${this.parser.parseInline(tokens)}</a>`;
      },
      table(token) {
        const cell = (c, tag) => `<${tag}>${this.parser.parseInline(c.tokens)}</${tag}>`;
        const head = token.header.map((c) => cell(c, 'th')).join("");
        const rows = token.rows.map((r) => `<tr>${r.map((c) => cell(c, "td")).join("")}</tr>`).join("");
        return `<div class="table" tabindex="0"><table><thead><tr>${head}</tr></thead><tbody>${rows}</tbody></table></div>\n`;
      },
    },
  });
  return { html: marked.parse(markdown), headings };
}

/* Documentation: src/content/<lang>/<order>-<slug>.md, with title, group and description on top. */
const github = "https://github.com/gustavofvs/brixell-slicer";
const collect = (folder, needs) =>
  readdirSync(folder)
    .filter((f) => f.endsWith(".md"))
    .sort()
    .map((file) => {
      const [, front, body] = read(join(folder, file)).match(/^---\n([\s\S]*?)\n---\n([\s\S]*)$/) ?? [];
      if (!front) throw new Error(`${folder}/${file} has no front matter`);
      const meta = Object.fromEntries(front.split("\n").map((l) => [l.slice(0, l.indexOf(":")).trim(), l.slice(l.indexOf(":") + 1).trim()]));
      for (const key of needs) if (!meta[key]) throw new Error(`${folder}/${file} has no ${key}`);
      const { html, headings } = render(body);
      return { slug: file.replace(/^\d+-|\.md$/g, ""), order: file.slice(0, 2), ...meta, html, headings, text: plain(html) };
    });
const docs = {};
for (const lang of ["pt", "en"]) docs[lang] = collect(join(site, "src/content", lang), ["title", "group", "description"]);

/* Guides and comparisons: the same, in src/content/<kind>/<lang>, with the day they were last revised. */
const articles = {};
for (const kind of ["guides", "compare"]) {
  articles[kind] = {};
  for (const lang of ["pt", "en"]) articles[kind][lang] = collect(join(site, "src/content", kind, lang), ["title", "head", "group", "description", "updated"]).map(({ text, ...a }) => ({ ...a, words: text.split(" ").length }));
}
save("articles.json", articles);

/* The plugin guides live next to the code they describe. */
const guides = [
  ["build-a-plugin", "Build a plugin", "Write your first plugin in ten minutes, in plain JavaScript."],
  ["build-an-integration", "Connect a printer", "Teach the app to talk to a printer it does not know."],
  ["reference", "Plugin reference", "Everything a plugin can declare, receive and ask for."],
];
for (const [slug, title, description] of guides) {
  const { html, headings } = render(read(join(repo, "docs/plugins", `${slug}.md`)).replace(/^# .*\n/, ""), (href) => {
    const guide = href.match(/^([a-z-]+)\.md(#.*)?$/);
    if (guide && guides.some(([s]) => s === guide[1])) return `/en/docs/${guide[1]}${guide[2] ?? ""}`;
    if (/^(https?:|#)/.test(href)) return href;
    return new URL(href, `${github}/blob/main/docs/plugins/`).href;
  });
  docs.en.push({ slug, title, group: "Make plugins", description, html, headings, text: plain(html) });
}
const slugs = (lang) => new Set(docs[lang].map((d) => d.slug));
for (const lang of ["pt", "en"])
  for (const doc of docs[lang])
    for (const [, en, to] of doc.html.matchAll(/href="(\/en)?\/docs\/([a-z0-9-]+)/g)) if (!slugs(en ? "en" : "pt").has(to)) throw new Error(`${lang}/${doc.slug} links to missing page ${to}`);
save("docs.json", docs);
for (const lang of ["pt", "en"]) writeFileSync(join(out, `search-${lang}.json`), JSON.stringify(docs[lang].map(({ slug, title, description, text }) => ({ slug, title, description, text }))));
// The two languages of a page share its number, for the language switch.
const pairs = ({ pt, en }) => pt.map(({ slug, order }) => ({ pt: slug, en: en.find((d) => d.order === order)?.slug ?? null }));
save("nav.json", { docs: pairs(docs), guides: pairs(articles.guides), compare: pairs(articles.compare) });

/* The privacy policy: English is the original, Portuguese its translation. */
save("privacy.json", {
  en: render(read(join(repo, "docs/privacy.md")).replace(/^# .*\n/, "")).html,
  pt: render(read(join(site, "src/content/privacidade.md"))).html,
});

/* Release notes, newest first. */
const number = (v) => v.split(".").reduce((n, part) => n * 1000 + Number(part), 0);
const dates = JSON.parse(read(join(site, "src/content/release-dates.json")));
save(
  "releases.json",
  readdirSync(join(repo, "docs/releases"))
    .map((f) => f.match(/^v(\d+\.\d+\.\d+)\.md$/)?.[1])
    .filter(Boolean)
    .sort((a, b) => number(b) - number(a))
    .map((version) => {
      const [summary, rest = ""] = read(join(repo, "docs/releases", `v${version}.md`)).split("<!-- more -->");
      const clean = (text) => text.replace(/<!--[\s\S]*?-->/g, "").trim();
      // The page has its own download buttons and pictures.
      const notes = clean(rest).replace(/## (Install|See it)\n[\s\S]*?(?=\n## |\n\*\*Full changelog|$)/g, "");
      return { version, date: dates[version] ?? null, summary: render(clean(summary)).html, notes: render(notes).html };
    }),
);
console.log(`prepared ${printers.length} printers, ${docs.pt.length} + ${docs.en.length} doc pages, ${articles.guides.pt.length} guides, ${articles.compare.pt.length} comparisons`);
