# Opening a project from your site

A site can open a 3D file or a ready project straight in Brixell, for example
an order that someone made on a customizer. The person needs Brixell installed;
the link scheme is registered by the installer.

## The link

```
brixell://open?url=https%3A%2F%2Fexample.com%2Forders%2F42%2Fcup.3mf
```

`url` is the percent-encoded address of the file:

- It has to be `https`, and so does every redirect.
- The file can be STL, 3MF, OBJ, AMF, SVG or STEP, up to 300 MB. Its name comes
  from `Content-Disposition` or, without one, from the end of the address.
- The app sends no cookies. For a private file, sign the address and let it
  expire after a few minutes.

Brixell shows the name of the site and asks before it fetches anything. The
person can choose to always open links from that site, and undo it in
Settings › Help. The file opens as a project that is not saved yet, in a tab of
its own.

## Asking where each color is

A 3MF saved by Brixell carries its settings in `Metadata/brixell_project.json`:
printer, preset, changed values, filaments and the place of each part. Someone
else's printer has its spools in another order, so a project can ask:

```json
{
  "version": 1,
  "matrices": [],
  "app": {
    "askColors": true,
    "slots": [
      { "filament": "Anycubic PETG @Anycubic Kobra 4 0.4 nozzle", "color": "#d4af37", "name": "Gold" },
      { "filament": "Anycubic PETG @Anycubic Kobra 4 0.4 nozzle", "color": "#111111", "name": "Black" }
    ]
  }
}
```

(The other fields are left out here. Save a project in Brixell to see them all.)

With `askColors`, opening the project shows each color with its `name` and asks
which slot has it. When the app is connected to the printer, it reads the
spools and fills in its best guess. Parts, painted colors, filament changes and
purge volumes follow the answer. Printers that take one filament at a time are
not asked. A project saved after that no longer asks.
