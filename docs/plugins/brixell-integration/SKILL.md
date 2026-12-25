---
name: brixell-integration
description: Writes a plugin for Brixell Slicer - a new print mode, a tool, a panel, a file importer, a step in the slice, or an integration with a 3D printer (Bambu Lab, Creality, Prusa, Elegoo, Klipper/Moonraker, OctoPrint...). Use when someone asks for a Brixell Slicer plugin, extension, integration or printer driver, or wants to fix or review one.
license: AGPL-3.0-only
---

# Write a Brixell Slicer plugin

The result is a folder with `plugin.json`, `main.js` and a README. The code is one plain JavaScript file: no modules, no build, no
Node. It runs in a sandbox and does everything through the `brixell` object. Plugins need app version 0.3.0 or later.

## Read first

In the app's repository these are next to this skill, one folder up. Elsewhere, open them at
`https://raw.githubusercontent.com/gustavofvs/brixell-slicer/main/docs/plugins/`:

1. `reference.md`: every field, call and limit.
2. `brixell.d.ts`: the exact shape of each object.
3. `plugin.schema.json`: the rules for `plugin.json`.
4. The closest example, and copy its structure:

| The person wants | Example |
|---|---|
| A new way of printing | `examples/gentle-start` (the smallest one), `../../resources/plugins/wavy-walls` (changes lines), `../../resources/plugins/supportless` (changes settings) |
| A command that makes or changes parts | `examples/box-with-lid`, `examples/twisted-vase` (also changes the print settings) |
| A check before slicing | `examples/tall-parts` |
| Numbers or buttons on screen | `examples/print-price` |
| A change to the G-code | `examples/layer-on-screen` |
| To open a file type | `examples/open-off-files` |
| A printer | `examples/bambu-a1-mini`, and read `build-an-integration.md` |

If you cannot open them, stop and ask the person to attach them. Do not write the format from memory.

## Steps

### 1. Choose the smallest door

- Settings while a switch is on: a print mode with `settings`.
- Where, how fast or how much it prints: a print mode with `layer`. Prefer it to the `gcode` hook, because the preview, the time and the
  grams stay right.
- Text the printer needs that is not a line: the `gcode` hook.
- Something the person starts: a command. Something they watch: a panel.

If the format cannot do it (cameras, USB, Bluetooth, WebSocket, raw TCP, sign-in pages, custom screens), say so and stop. Do not pretend.

### 2. Write `plugin.json`

- `"minAppVersion": "0.3.0"`, and a `description` that says what the person gets, not how it works.
- Only the permissions and connections the code uses. Each one is shown to the person before installing.
- Passwords, tokens and access codes are `secret` settings, used as `{key}` in `password`, `username` or `headers`.
- Give numbers a `min` and a `max`, and every setting a good `default`.
- Write what people read in their language. For more than one, keep the texts in a `words.json` and pick with `brixell.language`, as `examples/tall-parts` does.

### 3. Write `main.js`

- Call `brixell.register({ … })` once, at the top level, not after an `await`.
- The ids in the code are the ids in `plugin.json`.
- When something fails, throw an `Error` with a sentence a person can understand.
- `brixell.ask` gives `null` when the person closes it: stop there, without an error.
- No `fetch`, `import`, `document` or `localStorage`. Use `brixell.http` with a connection, and `brixell.storage`.

**In `layer`:**

- The same layer and settings must always give the same lines. No randomness without a fixed seed, no counters between layers, no clock. For
  something that looks random, compute it from `index`, `x` and `y`.
- Copy lines with `{ ...path, … }` so that `from` stays. Leave `from` out only in new lines.
- Return nothing for layers you do not change.
- Keep points on the bed (`print.bed`) and leave the first layer alone unless that is the point.
- When you move points, use `brixell.geo.split` first, or long straight lines will not bend.

**In shapes:** millimetres, triangles counter-clockwise seen from outside, and closed, with no holes.

### 4. For a printer, research before code

Look for the maker's own documentation first, then for maintained open-source projects. Fill this table and show it to the person, with a link for
each answer:

| | Answer | Source |
|---|---|---|
| Does the maker allow third-party control, and with which mode or firmware? | | |
| Protocol and port for status and commands | | |
| How the file is sent, and in which format | | |
| Sign-in | | |
| Its own certificate (`selfSigned`) or a public one? | | |
| Full reports or only changes? | | |
| Values of the printer's state field | | |

- Mark an answer "not confirmed" when you have no source or the sources disagree. Never fill a gap with a guess.
- Do not copy code from a project unless its license fits the plugin's. Facts about a protocol are fine.
- In `print`, refuse when the printer is busy, send the file, check that it arrived, and only then start it.
- If the printer sends only changes, merge them, and forget everything in `connect`.
- Leave out of the status what the printer did not say.

### 5. Test

Check `plugin.json` against the schema. If you can run commands, run `node --check main.js`, and try the functions with a small fake `brixell`: normal
values, the smallest and the largest settings, an empty plate, a cancelled question, a wrong answer from the printer.

Then have the person install it: **Plugins › Add › From a folder**. After each change, **Reload from folder**.
Errors are in the log on the plugin's page; ask them to paste it.

If you could not run anything, say so.

### 6. Hand over

Tell the person, in this order: what it does and where to find it in the app, what was tested and how, every "not confirmed" answer, and what they
have to do on the printer, if there is one. For a print mode, tell them to look at the preview and print something small first. For a printer, remind
them to stay next to it the first time.

To publish it, follow "Publish a plugin" in the app's `CONTRIBUTING.md`.

## Never

- Use keys, tokens or private certificates taken from a maker's app or firmware, or work around a block the maker put in place.
- Put a secret in the code or in the README, or ask for one in `brixell.ask`.
- Send the person's parts, files or G-code anywhere without saying so in the `description`.
- Present the plugin as made by the printer's maker, or use its logo.
- Say it was tested on a printer when it was not.
