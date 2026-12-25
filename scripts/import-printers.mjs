#!/usr/bin/env node
/**
 * Builds resources/profiles/{bambu-lab,anycubic} and the printers' photos and
 * plates from checkouts of the vendors' slicers:
 *
 *   node scripts/import-printers.mjs --bambu <BambuStudio> --orca <OrcaSlicer>
 *
 * Each vendor becomes three lists (machine, process, filament), one profile per
 * line, still with `inherits` and `include`, so a diff shows what a new version
 * changed and the installer stays small. `crates/core/src/vendor.rs` reads them.
 * The photos need Python with Pillow.
 */
import { execFileSync } from "node:child_process";
import { copyFileSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const arg = (name) => {
  const at = process.argv.indexOf(`--${name}`);
  if (at < 0 || !process.argv[at + 1]) throw new Error(`missing --${name} <folder>`);
  return process.argv[at + 1];
};
const KINDS = { machine: "machine_list", process: "process_list", filament: "filament_list" };

/** Filament changer sold for each model, `null` when it prints one colour (docs/printers.md). */
const CHANGERS = {
  "Bambu Lab A1 mini": "AMS lite",
  "Bambu Lab A1": "AMS lite",
  "Anycubic Kobra 3": "ACE Pro",
  "Anycubic Kobra 3 V2": "ACE Pro",
  "Anycubic Kobra 3 Max": "ACE Pro",
  "Anycubic Kobra 3 Max V2": "ACE 2 Pro",
  "Anycubic Kobra S1": "ACE Pro",
  "Anycubic Kobra S1 Max": "ACE 2 Pro",
  "Anycubic Kobra X": "ACE",
};
/** Closed on all sides; the profiles do not say it, and ABS cracks on an open one (docs/printers.md). */
const ENCLOSED = new Set([
  ...["H3C", "H2D", "H2D Pro", "H2C", "H2S", "X2D", "P3C", "P2S", "P1S", "X1 Carbon", "X1E", "X1"].map((m) => `Bambu Lab ${m}`),
  ...["Kobra S1", "Kobra S1 Max", "4Max Pro", "4Max Pro 2"].map((m) => `Anycubic ${m}`),
]);
/** Order of the list the person picks from: newest lines first. */
const ORDER = [
  ...["H3C", "H2D", "H2D Pro", "H2C", "H2S", "X2D", "P3C", "P2S", "A2L", "A1", "A1 mini", "P1S", "P1P", "X1 Carbon", "X1E", "X1"].map((m) => `Bambu Lab ${m}`),
  ...["Kobra X", "Kobra S1 Max", "Kobra S1", "Kobra 3 Max V2", "Kobra 3 V2", "Kobra 3 Max", "Kobra 3", "Kobra 2 Max", "Kobra 2 Plus", "Kobra 2 Pro", "Kobra 2", "Kobra 2 Neo"].map((m) => `Anycubic ${m}`),
  ...["Kobra Max", "Kobra Plus", "Kobra", "Kobra Neo", "Vyper", "Chiron", "Predator", "4Max Pro 2", "4Max Pro", "i3 Mega S"].map((m) => `Anycubic ${m}`),
];

const json = (path) => JSON.parse(readFileSync(path, "utf8"));
const slug = (model) => model.toLowerCase().replace(/[^a-z0-9]+/g, "-");
const printable = (p) => p.instantiation === "true";

/** Every profile of a vendor by kind and name, and its printer models. */
function readVendor(profiles, name) {
  const index = json(join(profiles, `${name}.json`));
  const found = { version: index.version, models: [], machine: new Map(), process: new Map(), filament: new Map() };
  for (const [kind, list] of Object.entries(KINDS))
    for (const { sub_path } of index[list] ?? []) {
      const p = json(join(profiles, name, sub_path));
      found[kind].set(p.name, p);
    }
  for (const { sub_path } of index.machine_model_list ?? []) found.models.push(json(join(profiles, name, sub_path)));
  return found;
}

/** The profiles in `wanted` and everything they are made from, parents first. */
function withParents(all, wanted) {
  const out = new Map();
  const add = (name) => {
    if (!name || out.has(name)) return;
    const p = all.get(name);
    if (!p) throw new Error(`profile not found: ${name}`);
    add(p.inherits);
    for (const part of p.include ?? []) add(part);
    out.set(name, p);
  };
  for (const name of wanted) add(name);
  return [...out.values()];
}

function write(folder, vendor, source, found, filaments) {
  const dir = join(root, "resources/profiles", folder);
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  const lines = (list) => `[\n${list.map((p) => JSON.stringify(p)).join(",\n")}\n]\n`;
  const wanted = (map) => [...map.values()].filter(printable).map((p) => p.name);
  writeFileSync(join(dir, "machine.json"), lines(withParents(found.machine, wanted(found.machine))));
  writeFileSync(join(dir, "process.json"), lines(withParents(found.process, wanted(found.process))));
  writeFileSync(join(dir, "filament.json"), lines(withParents(filaments, wanted(filaments))));
  const models = found.models.map((m) => ({
    model: m.name,
    slug: slug(m.name),
    modelId: folder === "bambu-lab" ? m.model_id : undefined,
    changer: folder === "bambu-lab" ? (CHANGERS[m.name] ?? "AMS") : (CHANGERS[m.name] ?? null),
    order: ORDER.indexOf(m.name),
    plate: slug(m.bed_model.replace(/(_buildplate_model)?\.stl$/i, "")),
    enclosed: ENCLOSED.has(m.name),
  }));
  for (const m of models) if (m.order < 0) throw new Error(`give ${m.model} a place in ORDER`);
  models.sort((a, b) => a.order - b.order);
  writeFileSync(join(dir, "printers.json"), `${JSON.stringify({ type: "vendor", vendor, source, version: found.version, models }, null, 2)}\n`);
  return found.models;
}

/** Trims the empty margin, so every printer fills its card alike. */
const TO_WEBP = `
import sys
from PIL import Image
im = Image.open(sys.argv[1]).convert("RGBA")
im = im.crop(im.getchannel("A").point(lambda a: 255 if a > 8 else 0).getbbox())
side = max(im.size)
out = Image.new("RGBA", (side, side))
out.paste(im, ((side - im.width) // 2, side - im.height))
out.save(sys.argv[2], "WEBP", quality=88, method=6)
`;

function assets(profiles, name, models) {
  const photos = join(root, "apps/desktop/src/assets/printers/models");
  const plates = join(root, "apps/desktop/src/assets/beds");
  mkdirSync(photos, { recursive: true });
  for (const m of models) {
    execFileSync("python3", ["-I", "-c", TO_WEBP, join(profiles, name, `${m.name}_cover.png`), join(photos, `${slug(m.name)}.webp`)]);
    copyFileSync(join(profiles, name, m.bed_model), join(plates, `${slug(m.bed_model.replace(/(_buildplate_model)?\.stl$/i, ""))}.stl`));
  }
}

const bambuDir = join(arg("bambu"), "resources/profiles");
const orcaDir = join(arg("orca"), "resources/profiles");

const bambu = readVendor(bambuDir, "BBL");
assets(bambuDir, "BBL", write("bambu-lab", "Bambu Lab", "BambuStudio", bambu, bambu.filament));

const anycubic = readVendor(orcaDir, "Anycubic");
// Orca keeps the common filaments of every brand in a library of its own. Only
// the generic materials that fit any printer come along as presets; the others
// just as parents.
const library = readVendor(orcaDir, "OrcaFilamentLibrary").filament;
const filaments = new Map();
for (const [name, p] of library) {
  const generic = name.startsWith("Generic ") && printable(p) && !p.compatible_printers?.length;
  filaments.set(name, generic ? p : { ...p, instantiation: "false" });
}
for (const [name, p] of anycubic.filament) filaments.set(name, p);
assets(orcaDir, "Anycubic", write("anycubic", "Anycubic", "OrcaSlicer", anycubic, filaments));
