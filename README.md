# Brixell Slicer

![Brix, the app's mascot, next to a boat that is half printed and half glass](docs/assets/cover.webp)

A fast, lightweight 3D slicer with live printer control, a built-in 3D model hub, production queue, and marketplace/ERP workflows on the roadmap — built for people who print seriously or make a living from 3D printing. Available for **macOS, Windows, and Linux**.

> In active development. Download the latest build from
> [Releases](https://github.com/gustavofvs/brixell-slicer/releases/latest) and see
> [how to install it](docs/install.md). Installed apps check for and install signed updates automatically.

![Opening a project with four models, slicing it while Brix prints them on the plate, and the finished layer preview](docs/assets/demo-slicing.webp)

*Four models with 2.7 million triangles in total, sliced in under 5 seconds. Recorded frame by frame on a 4-core Linux machine and played at real speed. The interface in the recording is in Brazilian Portuguese; the app speaks eight languages.*

## Printer support

Slices for **every Bambu Lab and Anycubic FDM printer** (39 models, with their photo, their own build plate and the makers' presets for each nozzle):

- **Anycubic with Wi-Fi** (Kobra X, 4, 3, S1 and the larger Kobra 2 lines): sends and controls prints through the Anycubic Cloud.
- **Bambu Lab**: live panel and camera over your own network. With Developer Mode on, the app also controls the printer and starts prints; without it, prints go through Bambu Connect.
- **Older Anycubic**: exports the G-code for the memory card.

The full list and the current limits are in [Supported printers](docs/printers.md). Creality, Prusa, Elegoo, and Flashforge are planned for future releases.

You can also connect a printer yourself, with a [plugin](docs/plugins/README.md).

## What it does

### Fast native Rust slicer & 3D workspace
- **Multi-core Rust slicing engine** (`brixell-engine`, with OrcaSlicer / Anycubic Slicer Next as an optional fallback) featuring parallel Z-band slicing, disjoint multi-object fast-paths, and fast binary slice caching.
- **Zero-copy GPU-instanced preview**: inspect layer-by-layer toolpaths, line types, speed, flow, fan, temperature, travel moves, and G-code lines with adaptive outer-wall-preserving LOD for huge prints.

  ![Scrubbing through the layers of a sliced plate and colouring the lines by print speed](docs/assets/demo-preview.webp)

- **One-click Prepare Perfect**: repairs non-manifold/inverted meshes, picks the best overhang-minimizing print orientation, auto-scales oversized parts, smart-packs the build plate with overflow staged cleanly outside the bed, and suggests tree supports and brim — all with 1-click undo.
- **Full editing toolkit**: move, rotate, scale, lay on face, cut with connectors, boolean operations, split to objects/parts, modifiers/negative volumes, embossed/engraved 3D text, variable layer heights, support/seam/color painting, and built-in calibration tests (temperature, flow, pressure advance, retraction, max volumetric speed).
- **ACE multi-color printing**: configure filament slots, flush/purge matrix, layer pauses, and color changes directly on the preview.
- **Multi-project & multi-plate workflow**: browser-style pill project tabs with instant switching, side-by-side plates with smooth camera glide, separate print settings for any plate (new or copied from another one), a target-project picker when importing models, and confirmation modals protecting destructive and hardware-critical actions.

### Plugins
- **Add anything to the slicer**: new ways of printing, tools, panels, file formats, steps in the slice, and printers.
- **Official and community plugins, each with its own switch**. Official ones include printing without supports, with overhangs drawn as waves that hold each other, and wavy walls.
- **Safe by design**: plugins run in a sandbox, show what they may do before installing, and have their G-code checked for temperature and position.
- **Make your own** in plain JavaScript with two files, or have an AI write it: see the [plugin docs](docs/plugins/README.md).
- **Examples inside the app**: open one, read its code and copy it as the start of yours. There are examples of [print settings](docs/community-settings.md) too.

### Built-in 3D Model Hub (Thingiverse)
- **MakerWorld-style detail modal**: photo gallery, community stats, rich formatted descriptions, structured author print settings, printability pre-analysis, and live 3D preview directly on the slicer's PEI build plate.
- **Lightweight bulk downloads**: concurrent streaming downloads with UI-thread-free mesh parsing, offline cache management, and multi-file selection checkboxes.
- **Personal library**: favorites, print queue, custom collections, saved plate variants, and a print journal with one-click reprint.

### Live Printer Workbench (Anycubic Cloud, and Bambu Lab on your network)
- **Real-time monitoring**: current print progress, layers, elapsed/remaining time, ETA, filament used, speed modes, and pause/resume/cancel controls with confirmation.
- **Encrypted live camera**: on-demand Agora RTC stream from the printer, with light control.
- **Interactive 3D ACE Pro spools**: live remaining-gram tracking with real spool colors, perforated and classic spool styles (hold `Shift` and hover to rotate in true 3D), auto-feed controls, and a smart drying advisor with material presets.
- **Full remote control**: nozzle and bed temperatures, fan channels, axis jogs/home/disengage motors, AI spaghetti-detection settings, printer rename, and firmware update actions.
- **Brix copilot**: contextual printing advice in both the Slicer and the Printer Workbench with 1-click actions, plus an Astro-Bot-style import celebration with toggleable window shake.

### Print what you sell
- **Takes jobs from an ERP**: what was sold arrives ready to print, with its colors and deadline. Off until you connect one, with an [open contract](docs/erp.md) that any ERP can use.
- **Never prints the same order twice**, even when the app closes or the connection drops halfway.

### Desktop experience
- Minimalist Liquid Glass interface with light, dark, and system themes.
- Brix, the 3D mascot, prints your model while the slicer works and celebrates when it is done.

  ![Brix wrapping itself in filament, doing a flip, dancing and showing its spool](docs/assets/brix-moves.webp)

- Global command launcher (`Ctrl+K` / `Cmd+K`) spanning actions, settings, and hybrid local + remote model search.
- Signed automatic updates via GitHub Releases.

## On the roadmap

- Control Anycubic printers on your local network (LAN), and any printer from the browser.
- Creality, Prusa, Elegoo, and Flashforge support.
- Turn Shopee, Mercado Livre, and TikTok Shop orders into a production queue.
- Track stock, filament, costs, and real profit per order.
- Connect your own AI (Claude Code, Codex, Gemini CLI) through MCP to slice and create products and listings.

## Release notes

Every version is documented in full on the [Releases page](https://github.com/gustavofvs/brixell-slicer/releases).

## Contributing

Bug reports, ideas, code and printer integrations are welcome: read [CONTRIBUTING.md](CONTRIBUTING.md).

The app comes in eight languages, translated with AI from the Portuguese original. Native speakers are very welcome to
[correct them](docs/translating.md).

## Privacy

No ads and no usage tracking. What the optional account stores is in the [privacy policy](docs/privacy.md).

## License

[AGPL-3.0](LICENSE)
