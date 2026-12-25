# Build a plugin

This guide makes a plugin that prints the first layers slower, first with a setting and then by changing the lines themselves.
You need the app and a text editor. The names on screen are given in English; use the globe at the top of the app to switch.

To skip the typing, **Plugins › Create one** in the app writes the two files for you, with a small plugin of the kind you
pick. This guide explains what is in them. The finished plugin is also in the app, as the example [Gentle start](examples/gentle-start).

## 1. Two files in a folder

`gentle-start/plugin.json` says what the plugin is and what it adds:

```json
{
  "$schema": "https://raw.githubusercontent.com/gustavofvs/brixell-slicer/main/docs/plugins/plugin.schema.json",
  "manifestVersion": 1,
  "id": "gentle-start",
  "name": "Gentle start",
  "version": "1.0.0",
  "description": "Prints the first layers slower, so that they hold on to the bed.",
  "author": { "name": "Your name" },
  "license": "MIT",
  "minAppVersion": "0.3.0",
  "permissions": ["toolpaths"],
  "contributes": {
    "printModes": [
      {
        "id": "gentle",
        "name": "Gentle start",
        "description": "Slows down the first layers. Good for small parts that come loose.",
        "layers": true
      }
    ]
  },
  "settings": [
    { "key": "layers", "type": "number", "label": "Layers", "default": 3, "min": 1, "max": 20, "step": 1, "mode": "gentle" },
    { "key": "speed", "type": "number", "label": "Speed", "unit": "mm/s", "default": 25, "min": 5, "max": 100, "mode": "gentle" }
  ]
}
```

`gentle-start/main.js` says what it does:

```js
brixell.register({
  printModes: {
    gentle: {
      layer({ index, paths }, { settings }) {
        // Nothing back means the layer stays as it was.
        if (index >= settings.layers) return;
        return paths.map((p) => ({ ...p, speed: settings.speed }));
      },
    },
  },
});
```

The ids match: `gentle` in `plugin.json` is `printModes.gentle` in the code. The app draws the switch and the two fields.

## 2. Try it

1. In the app, open **Plugins**, then **Add › From a folder**, and pick `gentle-start`.
2. Read what it asks for and install it.
3. On the plate, turn on **Gentle start** under **Print modes** and slice.
4. In the preview, color the lines by speed: the first layers are slower.

A plugin installed from a folder is read where it is. After a change, open its page and choose **Reload from folder**.
`console.log` and errors show up in the log on the same page.

## 3. Ask for only what you need

Each permission is shown to the person before installing, in plain words. If a call needs one you did not list, it fails and the
error names it. Hooks and print modes often need less than you think: `afterSlice` gets the time and the grams with no permission
at all.

A plugin that can see the plate and also talk to a website gets an extra warning, because it could send someone's design away.

## 4. Pick the right door

| To | Use |
|---|---|
| Change settings while a switch is on | a print mode with `settings` |
| Change where the nozzle goes | a print mode with `layers: true` and `layer` |
| Check something before every slice, or stop it | the `beforeSlice` hook |
| Edit the text sent to the printer | the `gcode` hook |
| Do something when the person asks | a command |
| Show numbers and buttons | a panel |
| Open a new file type | an importer |
| Talk to a printer | [`printer`](build-an-integration.md) |

Prefer `layer` to `gcode`. The app shows changed lines in the preview, and counts their time and filament.

## 5. Things that trip people up

- **`layer` gets one layer at a time and cannot remember the last one.** The app may slice in pieces, keep old results or start in
  the middle. The same layer and settings must always give the same answer, so do not use `Math.random()` or a counter.
- **Return new lines, do not edit forever.** Keep `from` when you change a line (`{ ...p, points }` does). It carries the filament
  and the object's own settings. Leave it out only in lines you invent.
- **Work in a loop needs an end.** A plugin that does not answer for about 45 seconds is stopped.
- **Units** are millimetres, millimetres per second, degrees Celsius, grams and seconds.
- **Shapes** need their triangles counter-clockwise seen from outside, or the part is inside out.

## 6. Share it

Put the folder in a public GitHub repository, with a README and a license. People can install it with the repository's address, or
with the address of the folder when one repository has several plugins.

For a single file, zip the contents of the folder (`plugin.json` at the top) and name it `gentle-start.brixell-plugin`.

To be in the app's community list, see [Publish a plugin](../../CONTRIBUTING.md#publish-a-plugin).

When you change it, raise `version`. Never change `id`: the app would take it for another plugin.
