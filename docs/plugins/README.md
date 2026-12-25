# Plugins

A plugin adds something to Brixell Slicer: a new way of printing, a tool, a panel, a file format, a step in the slice, or a
whole printer. Anyone can write one, in plain JavaScript, with two files and nothing to compile.

Plugins work from version **0.3.0** of the app, on macOS, Windows and Linux.

## What a plugin can add

| It adds | For example | Where it shows up |
|---|---|---|
| **Print modes** | Printing without supports, wavy walls | Switches in the slicer's sidebar |
| **Commands** | A box of the size you ask for | The app's search, the plugin's page and, if you want, the right-click menu of a part |
| **Panels** | The price of the plate | A window over the plate |
| **Importers** | Opening OFF models | Open, and dropping a file on the plate |
| **Slicing steps** | A message on the printer's screen at each layer | They run by themselves when you slice |
| **A printer** | A Bambu Lab A1 mini on your own network | The printer menu of the plate, and its own screen |

One plugin can add several of these.

## Use plugins

Open the **Plugins** tab. **Official** plugins come with the app: turn on the ones you want. **Community** plugins are made by
other people. Install one from:

- the community list, where every plugin was reviewed and is locked to the version that was reviewed;
- a GitHub address, such as `https://github.com/someone/their-plugin`;
- a `.brixell-plugin` file.

Before installing, the app shows what the plugin may do. If a new version asks for more, it stays off until you accept.
Plugins from an address or a file were not reviewed by anyone, so install only the ones whose author you trust.

## Make one

The quickest start is inside the app: open **Plugins › Create one**, write what you want, and it makes a folder with a
small plugin that already works, or a request ready to paste in a chat with an AI.

| You want to | Read |
|---|---|
| Write your first plugin in ten minutes | [Build a plugin](build-a-plugin.md) |
| Connect a printer | [Build a printer integration](build-an-integration.md) |
| Look something up | [Reference](reference.md), [types for your editor](brixell.d.ts), [`plugin.json` schema](plugin.schema.json) |
| Start from something that works | [Examples](#examples) |
| Have an AI write it | [Below](#have-an-ai-write-it) |
| Put it in the community list | [Contributing](../../CONTRIBUTING.md#publish-a-plugin) |

### Examples

The app comes with these, turned off, under **Plugins › Examples to learn from** (from version 0.5.0). Open one to read its code. **Copy to a folder**
gives you the same files under your own name, already installed, for you to change.

| Example | Shows |
|---|---|
| [gentle-start](examples/gentle-start) | The smallest useful one: a print mode that changes the lines of each layer |
| [tall-parts](examples/tall-parts) | A look at the plate before slicing, which changes settings for that slice or stops it with a message |
| [twisted-vase](examples/twisted-vase) | A part drawn with maths, and settings changed to match it |
| [box-with-lid](examples/box-with-lid) | A command that asks for sizes and adds parts to the plate |
| [print-price](examples/print-price) | A panel with settings, updated after each slice |
| [layer-on-screen](examples/layer-on-screen) | A change to the finished G-code |
| [open-off-files](examples/open-off-files) | An importer for a new file format |
| [bambu-a1-mini](examples/bambu-a1-mini) (not in the app) | A printer over MQTT and FTPS. Tested against a simulated printer only |
| [supportless](../../resources/plugins/supportless) (official) | A print mode that only changes settings |
| [wavy-walls](../../resources/plugins/wavy-walls) (official) | A print mode that redraws the lines of each layer |

They were checked in the app and by automated tests, not with a real print yet. Those with a `words.json` speak the eight languages of the app: copy
that idea if you want yours to do the same.

## What keeps you safe

- A plugin runs in a sandbox. It has no access to your files, your accounts, the internet or the rest of the app. It can only
  ask the app, and the app checks each request against what you accepted.
- The app makes the network connections, only to the addresses in the plugin's `plugin.json`. Passwords stay in the system's
  keychain, and the plugin never reads them.
- G-code changed by a plugin is checked before it is used. It cannot heat past the limits of your filaments, leave the
  printer's area, write to the printer's memory or skip homing. Lines drawn by a print mode are checked too.
- A plugin that gets stuck is stopped. One that breaks three slices in a row is turned off, and the app says why.

These rules limit the damage; they do not make every plugin good. A plugin can still draw lines that print badly, and a printer
plugin can give its printer any order. Look at the preview, and stay near the printer the first time.

## Have an AI write it

Everything an AI needs is in one skill, [brixell-integration](brixell-integration/SKILL.md). It covers every kind of plugin.

**ChatGPT, Claude, Gemini or another chat that can open links.** Paste this, with your idea in the first line:

```text
Write a Brixell Slicer plugin that: adds a command to make a drawer organizer with the number of slots I choose.

First read these and follow them exactly:
https://raw.githubusercontent.com/gustavofvs/brixell-slicer/main/docs/plugins/brixell-integration/SKILL.md
https://raw.githubusercontent.com/gustavofvs/brixell-slicer/main/docs/plugins/reference.md
https://raw.githubusercontent.com/gustavofvs/brixell-slicer/main/docs/plugins/brixell.d.ts
https://raw.githubusercontent.com/gustavofvs/brixell-slicer/main/docs/plugins/plugin.schema.json

If you cannot open one of them, stop and tell me which, so I can attach the file.
```

For a printer, write "connects the app to my Bambu Lab A1 mini over the local network" and add these two:

```text
https://raw.githubusercontent.com/gustavofvs/brixell-slicer/main/docs/plugins/examples/bambu-a1-mini/plugin.json
https://raw.githubusercontent.com/gustavofvs/brixell-slicer/main/docs/plugins/examples/bambu-a1-mini/main.js
```

If the chat cannot open links, download the files and attach them. Save what it gives you as `plugin.json` and `main.js` in a new
folder, then in the app choose **Plugins › Add › From a folder**. If something fails, copy the plugin's log back to the chat.

**Claude Code, Codex and other coding agents.** Copy the `brixell-integration` folder into the agent's skills folder
(`.claude/skills/` or `.agents/skills/` in your project) and ask for the plugin.
