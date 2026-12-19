# Brixell Slicer

A 3D slicer with printer control, production queue, ERP and marketplace integration, for people who
make a living from 3D printing. macOS and Windows.

> In active development. Download the latest build from
> [Releases](https://github.com/gustavofvs/brixell-slicer/releases/latest) and see
> [how to install it](docs/install.md).

## What it does

- **Slices** with its own fast Rust engine (OrcaSlicer as a fallback), with ready-made profiles,
  starting with the Anycubic Kobra 4 Combo and its ACE multi-color unit. Every setting is explained.
- **Sends prints** to your printer through the Anycubic Cloud, with layer pauses and ACE slots.
- **Calibrates**: temperature, flow, pressure advance, retraction and max speed tests.
- **Finds models** in a built-in catalog (Thingiverse) and opens them straight on the plate.

## On the roadmap

- Control and watch printers on your local network and from the browser.
- Turn Shopee, Mercado Livre and TikTok Shop orders into a production queue.
- Track stock, filament, costs and real profit per order.
- Use your own AI (Claude Code, Codex, Gemini CLI) through MCP to slice and create products and listings.

## Release notes

Every version is explained in full on the [Releases page](https://github.com/gustavofvs/brixell-slicer/releases).

## License

[AGPL-3.0](LICENSE)
