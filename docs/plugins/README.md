# Integration plugins

A plugin teaches Brixell Slicer to talk to a printer it does not know. Anyone can write one for their own printer,
in any language that compiles to WebAssembly, without touching the app's code.

## Status

**This is a design draft. No released version of the app can install plugins yet.**

What you can do today: write a plugin, compile it and test its logic without a printer, like the
[A1 mini example](example-bambu-a1-mini). What you cannot do yet: install it, connect it to a printer or publish it.
The format can still change until the app supports it. When that happens, this section and the
[release notes](https://github.com/gustavofvs/brixell-slicer/releases) will say so.

## Pick your way

| You want to | Read |
|---|---|
| Write a plugin yourself, step by step | [Build an integration](build-an-integration.md) |
| Have an AI write it | [Below](#have-an-ai-write-it) |
| Look up a field, an event or an action | [Reference](reference.md) |
| Check a `plugin.json` | [plugin.schema.json](plugin.schema.json) |
| Say the format does not fit your printer | [Contributing](../../CONTRIBUTING.md#integrations) |

## How it works

A plugin is a translator. It never opens a network connection itself:

1. `plugin.json` lists the addresses and protocols the printer uses, and what to ask the user (IP address, access code).
2. The app connects, and keeps the passwords.
3. When something happens, the app calls the plugin's only function, `handle`, with an **event**: a message arrived, the
   user pressed Pause, there is a file to print.
4. The plugin answers with the printer's **status** and a list of **actions**: publish this message, upload the file.
5. The app checks each action against `plugin.json` and carries it out.

So a plugin can only reach what its `plugin.json` declares, which the app will show to the user before installing. It
cannot read files, see passwords or run other programs. It can still control the printer, so install only plugins you trust.

## What the first version covers

Printers reached over HTTP, MQTT or FTPS, with status, sending prints, pause, resume, stop, temperatures, light, speed
modes and filament slots.

Not covered: cameras, sign-in pages (OAuth), Bluetooth, USB, other raw network protocols, and plugins that are not for
printers.

## Have an AI write it

Everything an AI needs is in one skill, [brixell-integration](brixell-integration/SKILL.md).

**ChatGPT, Claude, Gemini or another chat that can open links.** Paste this, with your printer in the first line:

```text
Write a Brixell Slicer integration for: Bambu Lab A1 mini, over the local network.

First read these and follow them exactly:
https://raw.githubusercontent.com/gustavofvs/brixell-slicer/main/docs/plugins/brixell-integration/SKILL.md
https://raw.githubusercontent.com/gustavofvs/brixell-slicer/main/docs/plugins/reference.md
https://raw.githubusercontent.com/gustavofvs/brixell-slicer/main/docs/plugins/plugin.schema.json
https://raw.githubusercontent.com/gustavofvs/brixell-slicer/main/docs/plugins/example-bambu-a1-mini/plugin.json
https://raw.githubusercontent.com/gustavofvs/brixell-slicer/main/docs/plugins/example-bambu-a1-mini/src/lib.rs

If you cannot open one of them, stop and tell me which, so I can attach the file.
```

If the chat cannot open links, download those five files and attach them.

**Claude Code, Codex and other coding agents.** Copy the `brixell-integration` folder into the agent's skills folder
(`.claude/skills/` or `.agents/skills/` in your project) and ask for the integration.

An AI can get a printer's protocol wrong with full confidence. Ask it for the source of each command, run the tests, and
stay next to the printer for the first print.
