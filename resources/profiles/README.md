# Printer profiles

Profiles in OrcaSlicer's format (flattened JSON, no `inherits`), used by the engine and the command-line
bridge, and as the starting values of the app's settings.

## anycubic-kobra-4

- **Source:** Anycubic Slicer Next 2.0.0.7 (macOS), folder `Contents/Resources/profiles/Anycubic`,
  profiles `Anycubic Kobra 4 0.4 nozzle`. Copied unchanged on 2026-12-18.
- **License:** AGPL-3.0, the same as Anycubic Slicer Next (derived from OrcaSlicer, Bambu Studio and
  PrusaSlicer). Credits to Anycubic and to the authors of those projects.
- **Content:** the machine (260 × 260 × 260 mm bed, Klipper firmware, ACE filament changes), 9 process
  profiles (0.08 to 0.28 mm) and 20 filament profiles for the 0.4 mm nozzle.

To update: copy the `*Kobra 4 0.4 nozzle*` files again from a newer Anycubic Slicer Next, apply the table
below to the `Recommended` files, and run `cargo test -p brixell-core`.

### Recommended presets (ours)

The `Recommended` process profiles are Anycubic's `Standard` ones with these changes. `0.20mm Recommended`
is the app's default; Anycubic's own nine stay in the list, untouched.

| Layer (mm) | Outer wall and top (mm/s) | Bottom layers | Sparse infill |
|---|---|---|---|
| 0.08 | 60 and 120 (same) | 7 (same) | grid → cubic |
| 0.12 | 60 and 150 (same) | 3 → 5 | grid → cubic |
| 0.16 | 200 → 120 | 3 → 4 | grid → cubic |
| 0.20 | 200 → 120 | 3 → 4 | grid → cubic |
| 0.24 | 200 → 110 | 3 (same) | grid → cubic |
| 0.28 | 200 → 100 | 3 (same) | grid → cubic |

- **Speed:** at 0.20 mm, 200 mm/s asks for 15 mm³/s of plastic, over the 12 mm³/s Anycubic sets for its PLA,
  so visible lines ran at the limit of the hotend. The new speeds leave a margin.
- **Infill:** grid lines cross at the same spot on every layer, where plastic piles up and the nozzle can
  scrape. Cubic moves the crossings on each layer and takes the same time. Gyroid never crosses itself but
  made a 140 × 90 × 40 mm test part 34% slower.
- **Bottom:** three thin layers are little for a flat, closed base.

- **Prime tower:** 20 mm³ per change instead of 30. The Kobra purges by itself, off the plate, so the tower
  only gets the plastic flowing again. Two cubes of different colours use 1.4 g less in 100 changes.
- **Top surface:** 80 mm/s, and its lines reach 25% into the walls instead of 15% (OrcaSlicer's default). The
  first real print, a one-colour Brix on 23 December 2026, showed small gaps along the edge of its flat top.
  At 120 mm/s these lines need 10 of the 12 mm³/s the PLA melts. The Brix takes 6 seconds longer.

These come from the profile's own limits, the OrcaSlicer documentation, slicing tests and that first print.
They have not been compared with the stock profiles in real prints yet.

### Extreme preset (ours)

`0.20mm Extreme` prints what you see slowly and everything else as fast as the filament melts. It is
`0.20mm Recommended` with these changes:

| Setting | From | To | Why |
|---|---|---|---|
| Outer wall | 120 mm/s | 80 mm/s | Cleaner surface; costs about 3% of the time of a large part |
| Walls | 2 | 3 | Keeps the infill from showing and gives back some strength |
| Sparse infill | 15% cubic | 10% lightning | Most of the time saved: it only holds up the top |
| Infill acceleration | 5000 to 6000 mm/s² | 10000 mm/s² | The value Anycubic recommends; walls keep theirs |
| Travel | 300 mm/s | 500 mm/s | Under the machine's 600 mm/s |

What it gives up: parts are light inside, so they suit decoration better than parts under load. Estimated
time against `0.20mm Recommended`, both sliced with our engine:

| Part | Anycubic PLA | Anycubic PLA High Speed |
|---|---|---|
| 140 × 90 × 40 mm block | 2 h 40 → 1 h 51 (31% less) | 2 h 16 → 1 h 42 (25% less) |
| Benchy | 43 → 43 min | 38 → 37 min |
| 20 mm cube | 15 → 15 min | 9 → 9 min |

Small parts gain almost nothing because each layer waits to cool, whatever the preset. PLA High Speed waits
less and melts faster (18 against 12 mm³/s). Not compared in real prints yet.

### Fewer colour changes (`brixell_color_blocks`)

Off in every profile; the app has a switch for it under Filaments. Parts of different colours grow in turns,
up to 3 mm at a time (three quarters of the profile's `nozzle_height`), instead of changing filament on every
layer. Parts need 5 mm between them; closer ones print layer by layer together, as do painted parts. There is
no prime tower in this mode. Estimates of our engine, `0.20mm Recommended`, Anycubic PLA:

| Plate | Layer by layer | In blocks |
|---|---|---|
| Two 20 mm cubes, 2 colours | 100 changes, 35.3 g, 2 h 35 | 7 changes, 8.7 g, 39 min |
| Three 20 mm cubes, 3 colours | 200 changes, 66.0 g, 4 h 59 | 14 changes, 13.9 g, 1 h 03 |

The grams follow the purge of 280 mm³ in Anycubic's macro. The printer decides the real one, so the saving in
grams is an estimate, and no real print has confirmed the mode yet.

### Less than a prime tower (`brixell_prime_in`)

After a change the first plastic comes out unevenly, so it needs a place that does not show. `tower`, the
default, builds the usual prime tower. The app has a switch under Filaments for `brix`:

- `inside`: each colour starts in the infill of its own parts. A tower grows only as high as some layer has too
  little infill.
- `brix`: a hollow Brix as tall as the last change takes the tower's place. Every colour prints its share of him
  first, then starts in the infill of its parts. Without room on the plate, or above 80 mm, it does what
  `inside` does. Not used when parts print in turns.

Estimates of our engine, `0.20mm Recommended`, Anycubic PLA, whole plate with purge:

| Plate | `tower` | `inside` | `brix` |
|---|---|---|---|
| Two 20 mm cubes, 2 colours | 35.3 g | 33.0 g | 32.3 g |
| Three 20 mm cubes, 3 colours | 66.0 g | 61.4 g | 60.3 g |
| Two Benchys, 2 colours | 90.5 g | 87.7 g | 88.7 g |

The printer purges the old colour off the plate by itself in every case, and that is most of the waste: fewer
changes save far more. No real print has confirmed these modes yet.

### Values per nozzle material

Anycubic keeps copies of some filament keys per nozzle (`_HS` for hardened steel, `_BRASS`) and leaves the
plain key at a value it does not print with (ABS: 205 °C plain, 270 °C in `_HS`). `use_nozzle_values` in
`crates/core/src/profiles.rs` picks the copy for the machine's `nozzle_type` before slicing.

## bambu-lab and anycubic

Every other printer of the two makers. Unlike the Kobra 4's, these keep `inherits` and `include`: each vendor
is three lists (`machine.json`, `process.json`, `filament.json`), one profile per line, and
`crates/core/src/vendor.rs` joins them when the app opens. `printers.json` holds what the app adds: the filament
changer, the build plate and the order in the list.

- **Source:** `bambu-lab` from [BambuStudio](https://github.com/bambulab/BambuStudio) (commit `9d78c04`),
  `anycubic` from [OrcaSlicer](https://github.com/SoftFever/OrcaSlicer) (commit `dfc6044`), December 2026.
- **License:** AGPL-3.0, the same as both projects and as this one.
- **To update:** `node scripts/import-printers.mjs --bambu <BambuStudio> --orca <OrcaSlicer>`, then
  `cargo test --release -p brixell-engine --test printers`, which slices for every printer with every quality and
  filament of its own.

## Printer photos

- `apps/desktop/src/assets/printers/models/*.webp`: the `*_cover.png` of the same two projects, reduced to WebP.

- `apps/desktop/src/assets/printers/kobra-4.webp`: the cover `Anycubic Kobra 4_cover.png` from the same
  Anycubic Slicer Next 2.0.0.7 folder, reduced to 640 px in WebP. Images and brands belong to
  Anycubic and Bambu Lab; used only to show which printer is selected, as slicers do.
