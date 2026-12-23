# Build a printer integration

This guide explains a plugin for the **Bambu Lab A1 mini** on the local network. The same steps work for another printer. The
finished code is in [examples/bambu-a1-mini](examples/bambu-a1-mini). New to plugins? Start with
[Build a plugin](build-a-plugin.md).

> The example was tested against a simulated printer, not a real A1 mini. If you try it on yours,
> [tell us](https://github.com/gustavofvs/brixell-slicer/issues) how it went.

## 1. Find out how the printer talks

Before any code, answer these questions, and note the source of each answer:

| Question | A1 mini |
|---|---|
| Does the maker allow it? | Yes, with **LAN Only Mode** and **Developer Mode** on. The printer then leaves Bambu Cloud and the Handy app ([Bambu Lab](https://wiki.bambulab.com/en/software/third-party-integration)). SimplyPrint lists firmware 01.05.00.00 or later for the A1 series ([steps](https://help.simplyprint.io/en/article/bambu-lab-lan-only-mode-and-developer-mode-how-to-enable-xa0hch/)). |
| How do I read the status and send commands? | MQTT over TLS, port 8883 ([OpenBambuAPI](https://github.com/Doridian/OpenBambuAPI/blob/main/mqtt.md)). |
| How do I send the file? | FTP over implicit TLS, port 990 ([OpenBambuAPI](https://github.com/Doridian/OpenBambuAPI/blob/main/ftp.md)). |
| How do I sign in? | User `bblp`, and the access code on the printer's screen as the password. |
| How do I know it is really the printer? | It has its own certificate ([OpenBambuAPI](https://github.com/Doridian/OpenBambuAPI/blob/main/tls.md)). With `selfSigned`, the app remembers the first one and refuses another. |
| What are the values of `gcode_state`? | `IDLE`, `PREPARE`, `SLICING`, `RUNNING`, `PAUSE`, `FINISH` and `FAILED`. **Not confirmed:** the sources above do not list them. |
| Which file does it print? | A `.gcode.3mf` with `Metadata/plate_1.gcode` inside. |

Bambu Lab does not document these messages. The community does, and its sources sometimes disagree: one writes `bed_leveling`,
another `bed_levelling`. When that happens, watch what the official app sends to **your** printer.

Use only what the maker gives the owner. A plugin with keys taken out of someone's app or firmware will not be accepted.

## 2. Check that the app can reach it

A plugin can use HTTP, HTTPS, MQTT, MQTT over TLS, and FTP over implicit TLS. Klipper (Moonraker), OctoPrint, PrusaLink and others
fit, because they have an HTTP interface. WebSocket, raw TCP, USB, Bluetooth, sign-in pages and cameras are not available yet. If
your printer needs one of them, open an issue.

The app also needs a slicing profile for the printer. Pick the closest one it already has, or import your own.

## 3. Describe it in `plugin.json`

See [the whole file](examples/bambu-a1-mini/plugin.json).

**Settings** are what the app asks the person. `host` is an address on their network. A `secret` goes to the system's keychain, and
your code never sees it.

```json
{ "key": "host", "type": "host", "label": "Printer address", "help": "The IP shown on the printer: Settings > WLAN.", "required": true },
{ "key": "code", "type": "secret", "label": "Access code", "required": true }
```

**Connections** are the only places the plugin can reach. `{host}` and `{code}` are filled in by the app:

```json
{
  "id": "printer", "protocol": "mqtts", "host": "{host}", "port": 8883,
  "username": "bblp", "password": "{code}", "selfSigned": true,
  "subscribe": ["device/{serial}/report"],
  "publish": ["device/{serial}/request"]
}
```

A printer with an HTTP key uses `headers`:

```json
{ "id": "api", "protocol": "http", "host": "{host}", "port": 7125, "headers": { "X-Api-Key": "{key}" } }
```

**The printer** is the name on the menu, the file it takes, the buttons it has, and questions asked before each print:

```json
"printer": {
  "name": "A1 mini",
  "jobFormat": "gcode.3mf",
  "features": ["pause", "resume", "stop", "setTemperature", "setLight"],
  "printOptions": [{ "id": "leveling", "label": "Level the bed first", "default": true }]
}
```

Use `gcode` unless the printer takes Bambu's `.gcode.3mf`, which the app can only write for Bambu Lab profiles.

## 4. Write the code

```js
brixell.register({
  printer: {
    async connect() {},          // open what you need, check that it answers
    async status() {},           // how it is now; asked every few seconds
    async print(job) {},         // send the file, then start it
    async command(name, value) {}, // the buttons in `features`
    message({ connection, topic, payload }) {}, // something arrived by MQTT
  },
});
```

**Over HTTP**, `status` asks and answers:

```js
async status() {
  const answer = await brixell.http("api", { path: "/printer/objects/query?print_stats&extruder&heater_bed" });
  if (!answer.ok) throw new Error(`the printer answered ${answer.status}`);
  const s = answer.json().result.status;
  return {
    state: { standby: "idle", printing: "printing", paused: "paused", complete: "finished", error: "error" }[s.print_stats.state] ?? "idle",
    nozzle: { now: s.extruder.temperature, target: s.extruder.target },
    bed: { now: s.heater_bed.temperature, target: s.heater_bed.target },
  };
}
```

**Over MQTT**, `connect` opens the line and `message` hears it. Keep what you heard and answer `status` from it. Many printers send
everything once and then only the changes, so merge them, and forget everything in `connect`.

**To print**, send first and start after. Wait for each step, so that a failed upload never starts an old file:

```js
async print(job) {
  await brixell.upload("files", `/${job.fileName}`, job);        // ftps
  await brixell.mqtt.publish("printer", topic, { /* start it */ });
}
```

With HTTP the file goes in a form. Check the answer:

```js
const sent = await brixell.http("api", {
  method: "POST",
  path: "/server/files/upload",
  multipart: [{ name: "file", file: "job", fileName: job.fileName }, { name: "print", value: "true" }],
  job,
});
if (!sent.ok) throw new Error(`the printer refused the file (${sent.status})`);
```

Refuse to print while the printer is busy. Throw an `Error` with a sentence the person can understand: the app shows it.

## 5. Test it

1. Without the printer: a small script that plays the printer finds most mistakes.
2. With the printer and no filament at risk: connect, compare every number with its screen, turn the light on and off.
3. A small print, with you next to it. Then pause, resume and stop.
4. Turn the printer off in the middle and see what the app says.

If the printer gets a new certificate after a reset, its page in **Plugins** has a button to trust it again (**Esquecer a impressora conhecida**).

Write in the README which model and firmware you tested, and what you did not test. Then
[publish it](../../CONTRIBUTING.md#publish-a-plugin).
