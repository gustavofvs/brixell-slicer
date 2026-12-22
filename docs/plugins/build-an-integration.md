# Build an integration

This guide builds a plugin for the **Bambu Lab A1 mini** on the local network. The same steps work for another printer.
The finished code is in [example-bambu-a1-mini](example-bambu-a1-mini).

> The app cannot install plugins yet ([status](README.md#status)). Steps 1 to 5 work today. Steps 6 and 7 describe what is
> planned.

You need [Rust](https://rustup.rs) and its WebAssembly target:

```sh
rustup target add wasm32-unknown-unknown
```

## 1. Find out how the printer talks

Before any code, answer these questions, and note the source of each answer:

| Question | A1 mini |
|---|---|
| Does the maker allow it? | Yes, with **LAN Only Mode** and **Developer Mode** on. The printer then leaves Bambu Cloud and the Handy app ([Bambu Lab](https://wiki.bambulab.com/en/software/third-party-integration)). SimplyPrint lists firmware 01.05.00.00 or later for the A1 series ([steps](https://help.simplyprint.io/en/article/bambu-lab-lan-only-mode-and-developer-mode-how-to-enable-xa0hch/)). |
| How do I read the status and send commands? | MQTT over TLS, port 8883 ([OpenBambuAPI](https://github.com/Doridian/OpenBambuAPI/blob/main/mqtt.md)). |
| How do I send the file? | FTP over implicit TLS, port 990 ([OpenBambuAPI](https://github.com/Doridian/OpenBambuAPI/blob/main/ftp.md)). |
| How do I sign in? | User `bblp`, and the access code on the printer's screen as the password. |
| How do I know it is really the printer? | Its certificate is signed by Bambu Lab's authority and names the serial number ([OpenBambuAPI](https://github.com/Doridian/OpenBambuAPI/blob/main/tls.md)). |
| What are the values of `gcode_state`? | `IDLE`, `PREPARE`, `SLICING`, `RUNNING`, `PAUSE`, `FINISH` and `FAILED`. **Not confirmed:** the sources above do not list them. |
| Which file does it print? | A `.gcode.3mf` with `Metadata/plate_1.gcode` inside. |

Bambu Lab does not document these messages. The community does, and its sources sometimes disagree: one writes
`bed_leveling`, another `bed_levelling`. When that happens, watch what the official app sends to **your** printer.

Use only what the maker gives the owner. A plugin with secret keys taken out of someone's app or firmware will
not be accepted. Bambu Lab's authority certificate is public, so it may go in the package.

## 2. Create the project

```text
bambu-a1-mini/
├─ plugin.json          what it is, what it asks, where it connects
├─ Cargo.toml
├─ src/lib.rs           the translator
├─ tests/events.rs      tests without a printer
├─ certs/bambu-ca.pem   the maker's public certificate authority
├─ profiles/a1-mini/    machine, process and filament profiles
├─ icon.svg             your own icon, not the maker's logo
├─ README.md
└─ LICENSE
```

Copy [`Cargo.toml`](example-bambu-a1-mini/Cargo.toml) from the example.

The profiles are the slicing settings for this printer, as OrcaSlicer JSON files with every value written out (no
`inherits`). See [the Kobra 4 ones](../../resources/profiles/anycubic-kobra-4). If you start from another slicer's
profiles, keep its license and credits.

## 3. Describe it in `plugin.json`

Start from [the example's file](example-bambu-a1-mini/plugin.json). The two important parts:

**Settings** are what the app asks the user. A `secret` goes to the system keychain, and your code never sees it.

```json
{ "key": "accessCode", "type": "secret", "label": "LAN access code", "required": true }
```

**Connections** are the only places the plugin can reach. `{host}`, `{serial}` and `{accessCode}` are filled in by the app:

```json
{
  "id": "printer",
  "protocol": "mqtts",
  "host": "{host}",
  "port": 8883,
  "username": "bblp",
  "password": "{accessCode}",
  "tls": { "ca": "certs/bambu-ca.pem", "serverName": "{serial}" },
  "subscribe": ["device/{serial}/report"],
  "publish": ["device/{serial}/request"]
}
```

Check the file against the [schema](plugin.schema.json). Editors such as VS Code do it as you type when `$schema` points
to it.

## 4. Write `handle`

The app calls `handle` with one event and expects one answer. This is the whole contract:

```rust
#[plugin_fn]
pub fn handle(Json(input): Json<Value>) -> FnResult<Json<Value>> {
    Ok(Json(answer(&input)))
}
```

Keep the work in a plain function (`answer`), so tests can call it. In
[the example](example-bambu-a1-mini/src/lib.rs) it does four things:

- **`start`**: the connection is up. Ask the printer for a full report.
- **`message`**: the printer reported something. The A1 mini sends only what changed, so the example merges it into
  `state`, which the app keeps and hands back in the next event. Then it translates `RUNNING` into `printing`, and so on.
- **`command`**: the user pressed a button. Answer with the message that does it.
- **`print`**: upload the file, then order the print. Actions run in order and stop at the first failure, so a failed
  upload never starts a print.

Leave unknown values as `null`, and never guess one: the app shows "unknown" instead of a wrong temperature. Ignore event
types you do not know, because newer app versions may add some.

## 5. Test without a printer

```sh
cargo test
cargo build --release --target wasm32-unknown-unknown
```

Save real messages from your printer (with the serial number and access code removed) and use them in the tests. At least
cover: a full report, a partial report, a paused print, a failed print, and the order to print with two filaments.

## 6. Test with the printer (planned)

The app will load a plugin straight from its folder, and show every event and action with the secrets hidden. Go in this
order, next to the printer:

1. Status only: compare every number with the printer's screen.
2. Light and temperature, with low values.
3. A small one-color print, then pause, resume and stop.
4. A print with two filaments.
5. Turn the printer off and on, and change the access code. The app must say what is wrong.

## 7. Package and share (planned)

The package is a zip named `bambu-a1-mini-0.1.0.brixell-plugin`, with `plugin.json` at the top and the compiled
`plugin.wasm` next to it. Anyone will be able to install it from a file. A plugin directory inside the app, with a review
before each version is listed, is planned too.
