// Draws the art of the setup from the app's own Brix and design:
//   assets/stage.bin   the frames of Brix, the build plate and the name on it, as WebP
//   dmg.tiff (in apps/desktop/src-tauri/installer), behind the icons of the Mac's disk window
//   assets/Inter.ttf   the letters the setup writes with (needs `pip install fonttools brotli`)
// Run it again when Brix changes: node apps/setup/art/record.mjs [folder for PNG copies]
import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync, mkdtempSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

const here = import.meta.dirname;
const desktop = resolve(here, "../../desktop");
const need = createRequire(join(desktop, "package.json"));
const { createServer } = await import(pathToFileURL(need.resolve("vite")).href);
const { chromium } = createRequire(import.meta.url)("playwright");
const SCALE = 2;
const BRIX = 560;
const copies = process.argv[2];
if (copies) mkdirSync(copies, { recursive: true });

const modules = join(desktop, "node_modules");
const server = await createServer({
  configFile: false,
  root: here,
  logLevel: "warn",
  cacheDir: join(tmpdir(), "brixell-setup-art"),
  resolve: { alias: [{ find: "@fontsource-variable/inter", replacement: join(modules, "@fontsource-variable/inter") }, { find: "@", replacement: join(desktop, "src") }, { find: /^three$/, replacement: join(modules, "three") }, { find: /^three\/addons/, replacement: join(modules, "three/examples/jsm") }] },
  server: { port: 1499, fs: { allow: [resolve(here, "../../..")] } },
});
await server.listen();
const browser = await chromium.launch({ args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"] });
const work = mkdtempSync(join(tmpdir(), "setup-art-"));
const entries = [];
try {
  const page = await browser.newPage({ deviceScaleFactor: SCALE, viewport: { width: 420, height: 300 } });
  page.on("pageerror", (e) => console.error(e));
  await page.goto("http://localhost:1499/");
  await page.waitForFunction(() => window.art);
  await page.evaluate(() => window.art.ready);
  const { clips, layers, fps } = await page.evaluate(() => ({ clips: window.art.clips, layers: window.art.layers, fps: window.art.fps }));
  const shot = async (name) => {
    entries.push({ name, png: await page.locator("#plate").screenshot({ omitBackground: true }), q: 88 });
  };
  await page.evaluate(() => window.art.plate(null));
  await shot("bed");
  const land = [];
  for (let l = 0; l <= layers; l++) {
    await page.evaluate((n) => window.art.plate(n), l);
    await shot(`name.${l}`);
    land.push(await page.evaluate((n) => window.art.ends(n), l));
  }
  const tips = {};
  for (const clip of clips) {
    const frames = await page.evaluate(([n, s]) => window.art.brix(n, s), [clip, BRIX]);
    tips[clip] = frames.map((f) => f.tip.map((x) => +x.toFixed(4)));
    frames.forEach((f, i) => entries.push({ name: `${clip}.${i}`, png: Buffer.from(f.png.split(",")[1], "base64"), q: 74 }));
  }
  // The Mac's disk window: the picture for common screens and the double one for Retina in a single file.
  const brix = entries.find((e) => e.name === "hello.24");
  const disk = [];
  for (const [i, scale] of [1, 2].entries()) {
    const dmg = await browser.newPage({ deviceScaleFactor: scale, viewport: { width: 720, height: 460 } });
    await dmg.goto("http://localhost:1499/dmg.html");
    await dmg.waitForFunction(() => window.dress);
    await dmg.evaluate(([png, tip]) => window.dress(png, tip), [`data:image/png;base64,${brix.png.toString("base64")}`, tips.hello[24]]);
    disk.push(join(work, `dmg${i}.png`));
    await dmg.screenshot({ path: disk[i] });
    if (copies) await dmg.screenshot({ path: join(copies, `dmg${i}.png`) });
  }
  execFileSync("python3", ["-c", `
import sys
from PIL import Image
one, two = (Image.open(p).convert("RGB") for p in sys.argv[1:3])
two.encoderinfo = {"dpi": (144, 144)}
one.save(sys.argv[3], save_all=True, append_images=[two], compression="tiff_lzw", dpi=(72, 72))
`, ...disk, join(desktop, "src-tauri/installer/dmg.tiff")]);
  entries.forEach((e, i) => writeFileSync(join(work, `${i}.png`), e.png));
  if (copies) entries.forEach((e) => writeFileSync(join(copies, `${e.name}.png`), e.png));
  writeFileSync(join(work, "list.json"), JSON.stringify(entries.map((e, i) => [`${i}.png`, e.q])));
  execFileSync("python3", ["-c", `
import json,sys
from PIL import Image
from concurrent.futures import ThreadPoolExecutor
w=sys.argv[1]
def go(e):
    Image.open(f"{w}/{e[0]}").convert("RGBA").save(f"{w}/{e[0][:-4]}.webp",quality=e[1],method=6,alpha_quality=90)
list(ThreadPoolExecutor().map(go,json.load(open(f"{w}/list.json"))))
`, work]);
  // [u32 length of the index][index as text][pictures]. Index lines: "name offset length x y",
  // where x y is the tip of the nozzle, 0..1; "land <layer> x0 y0 x1 y1" is where filament lands.
  const blobs = entries.map((_, i) => readFileSync(join(work, `${i}.webp`)));
  let at = 0;
  const lines = entries.map((e, i) => {
    const [clip, n] = e.name.split(".");
    const tip = tips[clip]?.[n] ?? [0, 0];
    const line = [clip, n ?? 0, at, blobs[i].length, ...tip].join(" ");
    at += blobs[i].length;
    return line;
  });
  land.forEach((ends, l) => lines.push(["land", l, ...ends.flat().map((x) => x.toFixed(2))].join(" ")));
  lines.push(`fps ${fps}`);
  const index = Buffer.from(lines.join("\n"));
  const head = Buffer.alloc(4);
  head.writeUInt32LE(index.length);
  const out = Buffer.concat([head, index, ...blobs]);
  writeFileSync(join(here, "../assets/stage.bin"), out);
  console.log(`stage.bin: ${entries.length} pictures, ${(out.length / 1e6).toFixed(2)} MB`);
} finally {
  await browser.close();
  await server.close();
}
// Only the letters of our languages, and out of WOFF2, which the setup can't read.
execFileSync("python3", ["-c", `
import sys
from fontTools import subset
o = subset.Options(layout_features=["kern", "calt", "ccmp", "tnum", "mark"])
f = subset.load_font(sys.argv[1], o)
s = subset.Subsetter(o)
s.populate(unicodes=[*range(0x20, 0x7f), *range(0xa0, 0x100), 0x2013, 0x2014, *range(0x2018, 0x201e), 0x2026])
s.subset(f)
f.flavor = None
f.save(sys.argv[2])
`, join(modules, "@fontsource-variable/inter/files/inter-latin-wght-normal.woff2"), join(here, "../assets/Inter.ttf")]);
