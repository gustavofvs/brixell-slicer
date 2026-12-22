# Plugin reference

Draft of manifest version 1 and API 1. [No released version of the app runs plugins yet](README.md#status).

## The package

A zip with the extension `.brixell-plugin`.

| File | |
|---|---|
| `plugin.json` | Required, at the top of the zip. |
| `plugin.wasm` | Required. The compiled plugin (`entry`). |
| `profiles/<model>/` | Required for each model. |
| `README.md`, `LICENSE` | Required. |
| `icon.svg` | Optional. Without it the app shows the first letter of the name. |
| `certs/*.pem` | Optional. Public certificate authorities only, never private keys. |

## `plugin.json`

The [schema](plugin.schema.json) is the full list of fields and rules. The ones that need explaining:

| Field | Meaning |
|---|---|
| `id` | Lowercase letters, numbers and hyphens. It names the plugin forever, so an update must keep it. |
| `kind` | Only `printer` for now. |
| `printer.jobFormat` | The file `print` receives: `gcode`, or `gcode.3mf` (G-code inside a 3MF, as Bambu Lab printers expect). |
| `printer.features` | What the user can do. The app only shows buttons for what is listed. `print` is required. |
| `printer.slots` | How many filament slots feed the nozzle. Leave it out for a single spool. |
| `printer.speedModes` | The choices for `setSpeedMode`, as `{ "mode": 1, "label": "Quiet" }`. |
| `pollSeconds` | Sends a `tick` event this often, for printers that have to be asked. |

### Settings

| `type` | The app shows | Your code gets |
|---|---|---|
| `host` | IP address or host name | text |
| `text`, `number`, `boolean`, `select` | the matching field | the value |
| `secret` | password field, saved in the system keychain | nothing |

### Connections

| `protocol` | Default port | Notes |
|---|---|---|
| `http`, `https` | 80, 443 | `headers` are added to every request. |
| `mqtt`, `mqtts` | 1883, 8883 | `subscribe` and `publish` list the allowed topics. |
| `ftps` | 990 | FTP over implicit TLS. |

`{key}` puts a setting's value in `host`, `username`, `password`, `headers`, `tls.serverName`, `subscribe` and `publish`.
`host` must be a fixed name or a single `host` setting: no wildcards. Secrets are allowed only in `password` and `headers`.

`tls` says how to recognize the printer when its certificate does not come from a public authority:

- `ca`: a certificate authority file in the package. `serverName` is the name the certificate must have.
- `"pin": "firstUse"`: accept the certificate of the first connection and refuse a different one later. Use it for printers
  that make their own certificate.

There is no option to skip the check.

## `handle`

The plugin exports one function, `handle`, using the [Extism](https://extism.org/docs/concepts/pdk) plug-in kit of your
language. It receives and returns JSON.

```json
{
  "api": 1,
  "now": 1798000000000,
  "settings": { "host": "192.168.0.20", "serial": "0309XXXXXXXXXXX" },
  "state": {},
  "event": { "type": "start" }
}
```

- `now`: milliseconds since 1970. The plugin has no clock of its own.
- `settings`: every setting except the secrets.
- `state`: whatever the plugin returned last time, `null` at first. The app empties it when it closes.

### Events

| `type` | When | Fields |
|---|---|---|
| `start` | The connections are up, also after a reconnection. | |
| `message` | An MQTT message arrived. | `connection`, `topic`, `payload` (JSON, or text if it is not JSON) |
| `response` | An HTTP request finished, whatever its status. | `connection`, `id`, `status`, `body` (JSON or text) |
| `tick` | Every `pollSeconds`. | |
| `command` | The user pressed a button. | `command` and its values, below |
| `print` | The user sent a print. | `job`, `options` |
| `failed` | An action could not be carried out. The app has already told the user. | `action` (its `type`), `connection`, `id`, `message` |

Ignore any other type: new ones can be added without a new API version.

**Commands:** `pause`, `resume`, `stop`, `setTemperature` (`target`: `nozzle` or `bed`, `value` in °C), `setLight`
(`on`), `setSpeedMode` (`mode`). The app asks for confirmation before stopping, and keeps temperatures within the
machine profile's limits.

**Print:**

```json
{
  "type": "print",
  "job": {
    "name": "Boat",
    "fileName": "boat.gcode.3mf",
    "sizeBytes": 1840233,
    "md5": "9e107d9d372bb6826bd81d3542a419d6",
    "estimatedMinutes": 42,
    "filaments": [
      { "index": 0, "slot": 2, "material": "PLA", "color": "#FF8800", "grams": 11.4 }
    ]
  },
  "options": { "bedLeveling": true, "flowCalibration": false, "vibrationCalibration": false, "timelapse": false }
}
```

`fileName` has only letters, numbers, `.`, `-` and `_`. `index` is the filament's number in the G-code (T0, T1...).
`slot` starts at 0, and is `null` for the external spool.

### The answer

```json
{ "state": {}, "status": { "state": "idle" }, "actions": [] }
```

Every field is optional. No `state` keeps the previous one, and no `status` leaves the screen as it is.

**`status`** is always the full picture, not only what changed:

| Field | Value |
|---|---|
| `state` | `idle`, `preparing`, `printing`, `paused`, `finished`, `cancelled`, `failed` or `unknown` |
| `job` | `name`, `progress` (0 to 100), `remainingMinutes`, `currentLayer`, `totalLayers` |
| `temperatures` | `nozzle`, `targetNozzle`, `bed`, `targetBed`, in °C |
| `slots` | list of `index`, `loaded`, `material`, `color` (`#RRGGBB`), `remainingPercent` |
| `light` | `true` or `false` |
| `speedMode` | one of `printer.speedModes` |
| `message` | a short text from the printer, such as an error code |

Use `null` for what the printer did not say. Offline is not a state: the app knows when a connection is down.

**`error`** refuses an event: `{ "code": "busy", "message": "optional detail" }`. The codes are `unsupported`, `busy`,
`notReady`, `badFile`, `badMapping` and `other`. The app explains them in the user's language.

### Actions

They run in order. If one fails, the rest are dropped and a `failed` event follows. For HTTP, no answer counts as a
failure, but a status such as 404 does not: check it in `response`.

| `type` | Fields |
|---|---|
| `mqtt.publish` | `connection`, `topic`, `payload` (JSON or text), `qos` (0 or 1) |
| `http.request` | `connection`, `id`, `method`, `path`, and `body` (JSON or text) or `multipart` |
| `ftp.upload` | `connection`, `file` (always `"job"`), `path` |

`multipart` is a list of `{ "name", "value" }` and `{ "name", "file": "job", "fileName" }`. For example, sending a file to
a printer with Moonraker:

```json
{
  "type": "http.request",
  "connection": "printer",
  "id": "upload",
  "method": "POST",
  "path": "/server/files/upload",
  "multipart": [
    { "name": "file", "file": "job", "fileName": "boat.gcode" },
    { "name": "print", "value": "true" }
  ]
}
```

## Limits

| | |
|---|---|
| Time per call | 2 seconds |
| Memory | 64 MB |
| `state` | 1 MB |
| Actions per answer | 20 |
| Package | 20 MB |

A plugin that fails several times in a row is turned off, and the app says why. The final numbers come with the first
version that runs plugins.

## Versions

`manifestVersion` and `api` change only when something existing breaks. Additions, such as a new event or status field,
keep the number, so ignore what you do not know. While this is a draft, version 1 itself can still change.
