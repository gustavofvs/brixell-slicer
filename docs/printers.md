# Supported printers

Brixell Slicer has the makers' own presets for these printers: start and end scripts, limits, qualities and
filaments. An automatic test slices for all of them, with every quality and filament each one has.

**What was not tested:** real prints. The files follow the makers' profiles and formats, but they have not been printed
on each machine yet. Watch the first layer, and please [open an issue](https://github.com/gustavofvs/brixell-slicer/issues)
if something is off.

## Bambu Lab

| Model | Build volume (mm) | Nozzles (mm) | Filament changer |
|---|---|---|---|
| H3C | 330 × 320 × 325 | 0.2, 0.4, 0.6, 0.8 | AMS |
| H2D | 350 × 320 × 325 | 0.2, 0.4, 0.6, 0.8 | AMS |
| H2D Pro | 350 × 320 × 325 | 0.2, 0.4, 0.6, 0.8 | AMS |
| H2C | 330 × 320 × 325 | 0.2, 0.4, 0.6, 0.8 | AMS |
| H2S | 340 × 320 × 340 | 0.2, 0.4, 0.6, 0.8 | AMS |
| X2D | 256 × 256 × 261 | 0.2, 0.4, 0.6, 0.8 | AMS |
| P3C | 256 × 256 × 260 | 0.2, 0.4, 0.6, 0.8 | AMS |
| P2S | 256 × 256 × 256 | 0.2, 0.4, 0.6, 0.8 | AMS |
| A2L | 330 × 320 × 325 | 0.2, 0.4, 0.6, 0.8 | AMS |
| A1 | 256 × 256 × 256 | 0.2, 0.4, 0.6, 0.8 | AMS lite |
| A1 mini | 180 × 180 × 180 | 0.2, 0.4, 0.6, 0.8 | AMS lite |
| P1S | 256 × 256 × 250 | 0.2, 0.4, 0.6, 0.8 | AMS |
| P1P | 256 × 256 × 250 | 0.2, 0.4, 0.6, 0.8 | AMS |
| X1 Carbon | 256 × 256 × 250 | 0.2, 0.4, 0.6, 0.8 | AMS |
| X1E | 256 × 256 × 250 | 0.2, 0.4, 0.6, 0.8 | AMS |
| X1 | 256 × 256 × 250 | 0.2, 0.4, 0.6, 0.8 | AMS |

The app reaches these printers over your own network, with no Bambu Lab account. In the **Printer** tab, choose **Link a
Bambu Lab** and type the access code shown on the printer's screen. What you can do then depends on a setting of the printer:

| | Developer Mode off | Developer Mode on |
|---|---|---|
| Watch the print, temperatures, notices and AMS | yes | yes |
| Camera and light | yes | yes |
| Send and start a print | through Bambu Connect | from the app |
| Pause, stop, speed, temperatures, fans, axes | no | yes |
| Bambu Handy and Bambu Lab's cloud | work | off while the mode is on |

Bambu Lab decides this, and only you can turn [Developer Mode](https://wiki.bambulab.com/en/knowledge-sharing/enable-developer-mode)
on, on the printer's screen. The app shows the steps. Without linking anything you can still:

- **Open in Bambu Connect:** the app hands the plate to [Bambu Connect](https://wiki.bambulab.com/en/software/bambu-connect),
  which sends it. Download it from that page once and sign in with the printer's Bambu Lab account. The app shows the
  steps the first time. Then, for every print: choose the plate, click **Print**, choose the printer and click **Send**.
- **Export `.gcode.3mf`:** for the memory card or USB drive, Bambu Studio or Bambu Connect.

The **H2C, H2D, H2D Pro and X2D** print with both nozzles: choose the nozzle of each filament under **Filaments**.

Limits for now:

- Linking, camera, control, sending and printing with two nozzles were tried against a simulated H2D, never on a real
  Bambu Lab.
- The nozzle that waits stays hot, so it may ooze. The app does not cool and reheat it between turns yet.
- The **H3C and P3C** print with their standard hotend only.

## Anycubic

| Model | Build volume (mm) | Nozzles (mm) | Filament changer | Sends from the app |
|---|---|---|---|---|
| Kobra 4 | 260 × 260 × 260 | 0.4 | ACE 2 Pro | Anycubic Cloud |
| Kobra X | 260 × 260 × 260 | 0.4 | ACE | Anycubic Cloud |
| Kobra S1 Max | 350 × 350 × 350 | 0.25, 0.4, 0.6, 0.8 | ACE 2 Pro | Anycubic Cloud |
| Kobra S1 | 250 × 250 × 250 | 0.4 | ACE Pro | Anycubic Cloud |
| Kobra 3 Max V2 | 426 × 420 × 501 | 0.25, 0.4, 0.6, 0.8 | ACE 2 Pro | Anycubic Cloud |
| Kobra 3 V2 | 255 × 255 × 260 | 0.2, 0.4, 0.6, 0.8 | ACE Pro | Anycubic Cloud |
| Kobra 3 Max | 426 × 420 × 501 | 0.4, 0.6, 0.8 | ACE Pro | Anycubic Cloud |
| Kobra 3 | 255 × 255 × 260 | 0.2, 0.4, 0.6, 0.8 | ACE Pro | Anycubic Cloud |
| Kobra 2 Max | 420 × 420 × 500 | 0.4 | none | Anycubic Cloud |
| Kobra 2 Plus | 320 × 320 × 400 | 0.4 | none | Anycubic Cloud |
| Kobra 2 Pro | 220 × 220 × 250 | 0.4 | none | Anycubic Cloud |
| Kobra 2 | 220 × 220 × 250 | 0.4 | none | no, export the file |
| Kobra 2 Neo | 220 × 220 × 250 | 0.4 | none | no, export the file |
| Kobra Max | 400 × 400 × 450 | 0.4 | none | no, export the file |
| Kobra Plus | 300 × 300 × 350 | 0.4 | none | no, export the file |
| Kobra | 220 × 220 × 250 | 0.4 | none | no, export the file |
| Kobra Neo | 220 × 220 × 250 | 0.4 | none | no, export the file |
| Vyper | 250 × 255 × 265 | 0.4 | none | no, export the file |
| Chiron | 400 × 400 × 450 | 0.4 | none | no, export the file |
| Predator | 370 × 370 × 455 | 0.4 | none | no, export the file |
| 4Max Pro 2 | 270 × 210 × 190 | 0.4 | none | no, export the file |
| 4Max Pro | 270 × 205 × 200 | 0.4 | none | no, export the file |
| i3 Mega S | 210 × 210 × 205 | 0.4 | none | no, export the file |

Printers on the Anycubic Cloud receive prints, and are followed and controlled, from the app. The others have no
network: export the G-code and take it on the memory card. Sending was built and tried with a Kobra 4; the others use the
same service but have not been tried. The app does not send a plate sliced for one model to another.

## How Brix fits its choices to each printer

Brix has no list of values per model. It reads the printer's own profile and works from it:

| It reads | It decides |
|---|---|
| Layer heights the maker ships for that nozzle | which one to use |
| Printing speeds and accelerations of the profile | slower or calmer ones, never faster than the maker's |
| Melt limit of the filament | how fast the outer wall may go |
| Nozzle size and hardness | wall count, glitter and fibre filaments |
| Closed or open frame | whether ABS, ASA, nylon and polycarbonate need a warning |

The profiles do not say whether a printer is closed, so `printers.json` does (`enclosed`). Closed: every Bambu Lab
model above except the A1, A1 mini, A2L and P1P; Anycubic Kobra S1, Kobra S1 Max, 4Max Pro and 4Max Pro 2.

**Adding a brand:** put its folder in `resources/profiles`. A test (`guide/printers.test.ts`) then runs Brix over each of
its printers with every material and answer, and fails if a choice breaks what the machine or filament allows.

Wall thickness for strong parts (about 2 mm) is our choice, guided by
[published strength tests](https://www.mdpi.com/2227-9717/13/9/2733).

**Which way a part lies.** Brix turns each part to leave the least surface in the air. Between positions that are about
as good, he prefers the one printed in one piece (crossing from piece to piece leaves strings) and, for parts that will
be pulled or bent, the one whose layers do not lie across the thin places. The first part printed with his settings, a
small bracket on a Kobra 4, showed why: standing up, it came out with strings between its two tabs, and the tabs felt as
if a very hard pull would break them.

**With no answers at all.** "Decide from the part alone" reads what a part is for from its shape: holes up to 12 mm or
open arms mean use, a round cup or vase gets closed walls, curved shapes are for looking at, and the rest gets the
middle way. He then slices the balanced option and, when another may be better, that one too. Finer layers win when they
add up to 20 minutes or 30%; on straight parts of over two hours, where layers look alike, taller ones win when they
save 15%. These limits are our choice, measured on 19 test shapes, and the times are estimates, not prints.

## Where the data comes from

- **Presets, plate models and photos:** BambuStudio, OrcaSlicer and Anycubic Slicer Next, all AGPL-3.0 like this
  project. Versions are in [resources/profiles/README.md](../resources/profiles/README.md).
- **Names and photos** belong to Bambu Lab and Anycubic and only show which printer is which. Brixell Slicer is not
  affiliated with or endorsed by either.
