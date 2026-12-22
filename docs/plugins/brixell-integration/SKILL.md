---
name: brixell-integration
description: Writes a Brixell Slicer integration plugin that connects a 3D printer (Bambu Lab, Creality, Prusa, Elegoo, Klipper/Moonraker, OctoPrint...) to the app. Use when someone asks for a Brixell Slicer plugin, integration or printer driver, or wants to fix or review one.
license: AGPL-3.0-only
---

# Write a Brixell Slicer integration

The result is a project folder with `plugin.json`, code that compiles to WebAssembly, tests that run without a printer, and
a README. The plugin is a translator: the app opens the connections and holds the passwords, and the plugin turns events
into a status and a list of actions.

**The format is a draft, and no released app version installs plugins yet.** Say so to the user before starting and in the
plugin's README, unless `docs/plugins/README.md` now says otherwise.

## Read first

In the app's repository these are next to this skill. Elsewhere, open them at
`https://raw.githubusercontent.com/gustavofvs/brixell-slicer/main/docs/plugins/`:

1. `reference.md`: every event, action, status field and limit.
2. `plugin.schema.json`: the rules for `plugin.json`.
3. `example-bambu-a1-mini/`: `plugin.json`, `Cargo.toml`, `src/lib.rs` and `tests/events.rs`. Copy its structure.

If you cannot open them, stop and ask the user to attach them. Do not write the format from memory.

## Steps

### 1. Pin down the printer

You need the exact model and how it is reached (local network, or the maker's cloud with an API key). Ask only for what the
request does not say.

### 2. Research the protocol

Look for the maker's own documentation first, then for maintained open-source projects. Fill this table and show it to the
user, with a link for each answer:

| | Answer | Source |
|---|---|---|
| Does the maker allow third-party control, and with which mode or firmware? | | |
| Protocol and port for status and commands | | |
| How the file is sent, and in which format | | |
| Sign-in | | |
| How to verify the certificate | | |
| Full reports or only changes? | | |
| Values of the printer's state field | | |
| How filament slots are numbered | | |

- Mark an answer "not confirmed" when you have no source or the sources disagree. Never fill a gap with a guess.
- Do not copy code from a project unless its license fits the plugin's. Facts about a protocol are fine.

### 3. Check that the format can do it

The first version has HTTP, HTTPS, MQTT, MQTTS and FTPS (implicit TLS). If the printer needs something else (WebSocket only,
raw TCP, Bluetooth, USB, a sign-in page), stop and tell the user what is missing. They can propose it, as explained in the
app's `CONTRIBUTING.md`. A camera is not supported: leave it out and say so.

### 4. Write `plugin.json`

- Declare only the connections and topics the code uses.
- Passwords, tokens and access codes are `secret` settings, used only in `password` or `headers`.
- List in `features` only what the code handles.
- Validate the file against the schema.

### 5. Write the code

Use Rust, unless the user prefers another language with an Extism plug-in kit.

- One exported function, `handle`, that calls a plain function the tests can use.
- Handle `start`, `command` and `print`, plus `message` for MQTT, or `tick` and `response` for HTTP. Ignore other events.
- If the printer sends only changes, merge them into `state`. Clear it on `start`.
- Return the full `status` every time. Use `null` for what is unknown, and `unknown` for a state you cannot translate.
- In `print`, upload first and start after, as separate actions in that order. With HTTP, if starting needs the upload's
  answer, start from the `response` event, and only after checking its `status`.
- Return an `error` for a command you do not support. Never panic on strange data from the printer.

### 6. Write the profiles

Machine, process and filament profiles in OrcaSlicer's JSON format, with all values written out (no `inherits`). Take them
from the maker's or OrcaSlicer's published profiles and keep their license and credits. **Never invent start G-code,
temperatures or bed size**: wrong values can damage the printer. If you cannot get them, leave them out and tell the user
that the plugin is not complete without them.

### 7. Test

Cover at least: a full report, a partial report (if the printer sends them), paused, failed, each command, `print` with two
filaments, an unknown event, and a message that is not what you expected. Then run:

```sh
cargo test
cargo build --release --target wasm32-unknown-unknown
```

If you cannot run commands, say that the code was not compiled and give the user these two lines.

### 8. Hand over

Tell the user, in this order: what works, what was tested and how, every "not confirmed" answer, and what they have to do
on the printer (turn on a mode, find the access code). Remind them to stay next to the printer for the first print.

## Never

- Use keys, tokens or private certificates taken from a maker's app or firmware.
- Work around a block the maker put in place, or hide the plugin as an official app.
- Turn off certificate checks, or put a secret in the code, the tests or the README.
- Say it was tested on a printer when it was not.
