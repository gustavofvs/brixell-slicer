# Plugin reference

Everything a plugin can declare and call. The exact shape of each object is in [brixell.d.ts](brixell.d.ts), and the exact rules of
`plugin.json` are in [plugin.schema.json](plugin.schema.json). For a guide, see [Build a plugin](build-a-plugin.md).

- [The package](#the-package)
- [`plugin.json`](#pluginjson): [permissions](#permissions), [contributes](#contributes), [settings](#settings), [connections](#connections)
- [What the plugin defines](#what-the-plugin-defines): [print modes](#print-modes), [hooks](#hooks), [panels](#panels), [importers](#importers), [printer](#printer)
- [What the plugin can call](#what-the-plugin-can-call)
- [Limits](#limits)

## The package

A folder, or the same folder zipped as `<name>.brixell-plugin`, with `plugin.json` at the top:

```text
my-plugin/
├─ plugin.json
├─ main.js
├─ icon.svg       optional: .svg, .png or .webp, square
└─ README.md      optional
```

File names use letters, digits, `.`, `-` and `_`. Files that start with a dot are left out.

`main.js` is one plain JavaScript file, run as a script: no `import`, no `require`, no Node. Bundle it first if you use modules or
TypeScript. It runs in a web worker without `fetch`, `WebSocket`, `importScripts`, `indexedDB` or a page. The language itself, timers,
`TextDecoder`, `crypto` and `WebAssembly` from bytes are there.

The plugin starts when it is first needed and may be stopped and started again at any time. Keep what matters in `brixell.storage`.

## `plugin.json`

| Field | |
|---|---|
| `manifestVersion` | `1` |
| `id` | Lowercase words joined by hyphens. Never changes |
| `name`, `description` | What the person reads |
| `version` | `1.2.3` |
| `beta`? | `true` while it is still being tried out. The app shows a Beta badge and asks before one of its print modes is turned on. Needs `minAppVersion` `0.5.0` |
| `caution`? | What to be careful with, 10 to 300 characters. Shown with the plugin and before a print mode is turned on. Needs `minAppVersion` `0.5.0` |
| `author` | `{ "name", "url"? }` |
| `license` | SPDX name, such as `MIT` |
| `repository`? | Its https address |
| `minAppVersion`? | First app version it works with. Use `0.3.0` or later |
| `main`? | The code, `main.js` if left out |
| `icon`? | A file of the package |
| `permissions`? | [Below](#permissions) |
| `contributes`? | [Below](#contributes) |
| `settings`? | [Below](#settings) |
| `connections`? | [Below](#connections) |

A field that does not exist is an error, so a typo never goes unnoticed.

### Permissions

| Permission | Lets it |
|---|---|
| `plate.read` | See the parts, their shapes, the printer and the print settings |
| `plate.edit` | Add, move, change and remove parts, and start a slice |
| `settings.edit` | Change print settings, in print modes, `beforeSlice` and `brixell.process` |
| `toolpaths` | Change the lines of each layer, in print modes with `layers` |
| `gcode` | Read and change the finished G-code |
| `files` | Open and save files the person picks |

Connections and printers need no permission of their own: the app shows them to the person in the same list.

### `contributes`

| Field | Entries |
|---|---|
| `printModes` | `id`, `name`, `description`, `layers`? |
| `commands` | `id`, `title`, `where`? (`["part"]` also puts it in the right-click menu of a part) |
| `panels` | `id`, `title` |
| `importers` | `id`, `name`, `extensions` (without the dot). Formats the app already opens stay with the app |
| `hooks` | Any of `"beforeSlice"`, `"gcode"`, `"afterSlice"` |
| `printer` | One object: `name`, `jobFormat` (`gcode` or `gcode.3mf`), `features`?, `printOptions`? (`id`, `label`, `default`?), `pollSeconds`? (2 to 300, normally 5) |

`features` are the buttons the printer has: `pause`, `resume`, `stop`, `setTemperature`, `setLight`.

### Settings

The app draws them on the plugin's page. With `mode`, they also show under that print mode's switch. Read them in `brixell.settings`.

| `type` | Value | Also takes |
|---|---|---|
| `text` | text | |
| `number` | number | `min`, `max`, `step`, `unit` |
| `toggle` | `true` or `false` | |
| `choice` | the `value` of one option | `options`: list of `{ "value", "label" }` |
| `host` | an address on the person's network, maybe with a port | |
| `secret` | never given to the plugin | |

Every type takes `key`, `label`, `help`?, `required`?, `mode`? and, except `secret`, `default`?.

### Connections

| Field | |
|---|---|
| `id` | The name used in `brixell.http`, `mqtt` and `upload` |
| `protocol` | `http`, `https`, `mqtt`, `mqtts` or `ftps` (implicit TLS) |
| `host` | A site such as `api.example.com`, or `{key}` of a `host` setting |
| `port`? | The protocol's own if left out. A port typed by the person wins |
| `headers`? | For HTTP. Sent with every request |
| `username`?, `password`? | |
| `selfSigned`? | The device makes its own certificate. The app remembers the first one and refuses another |
| `subscribe`?, `publish`? | For MQTT: the topics it may use, `+` and `#` allowed |

`{key}` in `headers`, `username`, `password` and topics is replaced by that setting. This is the only way to use a secret; topics cannot
hold one. A site on the internet needs `https`, `mqtts` or `ftps`, with a certificate the system trusts.

## What the plugin defines

`main.js` calls `brixell.register({ … })` once, right away, with the parts it has. Any function may be `async`. To say that something
failed, throw an `Error` with a sentence the person can understand.

| Part | Runs |
|---|---|
| `start()` | Once, before anything else |
| `settingsChanged(settings)` | After the person changes a setting |
| `commands[id]({ part? })` | When the person picks the command |
| `printModes[id]` | [Below](#print-modes) |
| `beforeSlice`, `gcode`, `afterSlice` | [Below](#hooks) |
| `panels[id]` | [Below](#panels) |
| `importers[id]({ name, bytes })` | [Below](#importers) |
| `printer` | [Below](#printer) |
| `message({ connection, topic, payload })` | When MQTT brings something, for a plugin that is not a printer |

### Print modes

A print mode is a switch in the slicer's sidebar. It can do either of these, or both.

**`settings(settings, { process, printer, parts })`** returns print settings to use while the mode is on, such as
`{ enable_support: false }`. What the person saved does not change. Needs `settings.edit`.

Settings use OrcaSlicer's names. See them all with `console.log(await brixell.process.get())`, or in
[settings.rs](../../crates/core/src/settings.rs). An unknown name, or a value out of range, is an error.

**`layer(layer, { print, settings })`** returns the lines to print in place of `layer.paths`, or nothing to leave the layer as it is. Needs
`"layers": true` and `toolpaths`.

`layer` has `index`, `z`, `height`, `outline` (the parts at this height), `below` (the parts one layer down) and `paths`. Each path has:

| Field | |
|---|---|
| `feature` | `outerWall`, `innerWall`, `overhangWall`, `sparseInfill`, `solidInfill`, `topSurface`, `bottomSurface`, `bridge`, `internalBridge`, `gapFill`, `ironing`, `skirt`, `brim`, `support`, `supportInterface` or `primeTower` |
| `points` | `[x0, y0, x1, y1, …]` in mm on the bed. A closed loop repeats its first point |
| `width` | Of the line, from 0.05 mm to 4 nozzles |
| `flow` | 0 to 3. `1` is what the engine would push |
| `speed` | 1 to 2000 mm/s. Never above what the filament can melt |
| `fan` | 0 to 100% |
| `z` | One height per point, relative to the layer: from one layer down to 5 mm up |
| `object` | Index in `print.objects` |
| `from` | Which of the received lines it was. Keep it on changed lines; leave it out on new ones |

The order of the list is the order of printing. The app adds the travel moves, retractions and G-code. All points must stay on the bed, with at
most 2 million per layer.

The app may ask for layers in any order, skip some, or reuse old answers. **The same layer and settings must always give the same lines.**

This only works with the Brixell engine, which is the normal one.

### Hooks

| Hook | Gets | May return |
|---|---|---|
| `beforeSlice(context)` | `process`, `printer` and `parts`, with `plate.read` or `settings.edit`; otherwise an empty object | `{ settings }` to change print settings for this slice (needs `settings.edit`), or `{ stop: "why" }` to not slice |
| `gcode(text, { settings })` | The whole G-code | The whole changed text |
| `afterSlice(result)` | `printSeconds`, `layerCount`, `gramsPerFilament`, `mmPerFilament`, `filamentChanges`, `height` | |

The app compares the changed G-code with the original. Lines that were there may move or go, but not the homing (`G28`). A new line:

- must be one of the usual printing commands: moves (`G0` to `G3`), `G4`, `G10`, `G11`, `G90` to `G92`, temperatures, fans, acceleration, speed and flow
  (10 to 300%), pressure advance, pauses, color changes, `M117`, `M118`, `M73`, `M300`, `M400` and a few more
  ([the full list](../../crates/plugins/src/guard.rs));
- stays inside the printer, and under the highest temperature of the plate's filaments;
- has one command, with each letter and its number together and used once: `G1 X10 Y5`, not `G1 X 10`;
- does not move the origin (`G92` only with `E`).

If a line breaks a rule, the slice stops and the app shows the line.

### Panels

`render()` returns what the panel shows, as a list of nodes. The app draws them, so they match the rest of it.

| Node | Fields |
|---|---|
| `text` (or just a string) | `text`, `tone`?: `normal`, `muted`, `good`, `warning`, `bad` |
| `heading` | `text` |
| `value` | `label`, `value` |
| `progress` | `value` (0 to 100), `label`? |
| `row` | `children` |
| `separator` | |
| `button` | `id`, `label`, `primary`?, `disabled`? |
| `field` | `id`, `value`, `field`: a setting of type `text`, `number`, `toggle` or `choice`, without its `key` |

`on({ id, value })` runs when a button is pressed or a field changes. After it, the panel is drawn again. Call `brixell.panel.update(id)` when
something else changed.

### Importers

Gets the file's `name` (without the extension) and `bytes`, and returns one shape or a list: `{ name?, positions, triangles? }`.
`positions` is `x, y, z` of each point in mm, and `triangles` has three indexes per triangle, counter-clockwise seen from outside. Without
`triangles`, every three points are a triangle. The app closes small gaps by itself.

### Printer

| Function | |
|---|---|
| `connect()` | The person opened the printer or sent a print. Open lines and check that it answers |
| `status()` | How the printer is now. Asked every `pollSeconds` while connected |
| `print(job)` | Send the file and start it. `job` has `fileName`, `name`, `sizeBytes`, `md5`, `options`, `printSeconds`, `layerCount`, `gramsPerFilament` |
| `command(name, value)` | One of `features`. `setTemperature` gets `{ part, celsius }` and `setLight` gets `true` or `false` |
| `message({ connection, topic, payload })` | MQTT brought something. `payload` is text |
| `disconnect()` | The person left. The app closes the lines after it |

`print`, `command` and `message` may return a status too, to show it right away.

A status has `state` (`offline`, `idle`, `preparing`, `printing`, `paused`, `finished` or `error`) and whatever else is known: `progress` (0 to 100),
`remainingSeconds`, `layer`, `layers`, `nozzle`, `bed` and `chamber` (`{ now, target? }` in °C), `light`, `job` and `message`. Leave out what the
printer did not say.

## What the plugin can call

Everything here returns a promise, except `settings`, `language`, `log` and `geo`.

| Call | Needs | |
|---|---|---|
| `brixell.settings` | | The person's settings, without the secrets |
| `brixell.language` | | The app's language, such as `en-US` or `pt-BR`. From version 0.5.0; missing before that |
| `log(…)`, `console.log(…)` | | Writes to the log on the plugin's page |
| `notify(text, kind?)` | | A short message. `kind`: `info`, `success`, `warning`, `error` |
| `ask({ title, text?, button?, fields })` | | Asks for values. Gives an object by `key`, or `null` if closed |
| `confirm(question)` | | `true` or `false` |
| `storage.get(key)`, `.set(key, value)`, `.remove(key)` | | Kept between sessions |
| `asset.text(path)`, `.bytes(path)` | | A file of the package |
| `panel.open(id)`, `.update(id)` | | |
| `plate.printer()` | `plate.read`, `plate.edit` or `settings.edit` | Name, nozzle, bed size and height |
| `plate.parts()` | `plate.read` | The parts of the current plate |
| `plate.mesh(id)` | `plate.read` | A part's shape, where it is on the plate |
| `plate.add(shape, { name?, replace? })` | `plate.edit` | Gives the new part's id |
| `plate.move(id, { x?, y?, rotation?, scale? })` | `plate.edit` | |
| `plate.duplicate(id)`, `.remove(id)`, `.arrange()` | `plate.edit` | |
| `process.get()` | `plate.read` or `settings.edit` | The print settings in use |
| `process.set(values)` | `settings.edit` | Changes them on the plate, as the person would |
| `slice()` | `plate.edit` | Slices and gives what `afterSlice` gets |
| `gcode()` | `gcode` | The G-code of the last slice |
| `files.open({ name?, extensions? })` | `files` | `{ name, bytes }`, or `null` |
| `files.save(name, data)` | `files` | `false` if the person gave up |
| `http(connection, request)` | a connection | [Below](#http) |
| `mqtt.open(connection)`, `.publish(connection, topic, payload)` | a connection | An object becomes JSON |
| `upload(connection, path, job)` | an `ftps` connection | Sends the print |
| `geo.length(points)` | | Length of a line |
| `geo.split(points, step)` | | The same line with points at most `step` mm apart |
| `geo.inside(loops, x, y)` | | Whether a point is inside `outline` or `below` |

### `http`

`request` takes `method` (`GET` if left out), `path` (starts with `/`), `headers`, and one of `body` (text), `json` or `multipart`. The answer has
`status`, `ok`, `contentType`, `text`, `base64` (when it is not text) and `json()`. A status such as 404 is an answer, not an error: check `ok`.
Redirects are not followed.

`multipart` is a list of `{ name, value }` and `{ name, file: "job", fileName }`. The second one is the print, and needs `job` in the request.

## Limits

| | |
|---|---|
| Package | 20 MB, 400 files |
| `main.js` | 4 MB |
| `brixell.storage` | 1 MB |
| No answer while busy | Stopped after about 45 seconds |
| Slicing step | 60 seconds per question |
| HTTP | 30 seconds, 15 minutes with a print; answers up to 16 MB |
| Failed slices in a row | 3, then it is turned off |

## Versions

`manifestVersion` changes only when something that works would break. New fields, calls and features come with a new app version: use
`minAppVersion` when you need one.
