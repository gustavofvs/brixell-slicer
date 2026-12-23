---
title: Print not sticking to the bed
head: 3D print not sticking to the bed: causes and fixes
group: When it goes wrong
description: Clean the plate, check nozzle distance and temperature, and add a brim. The right order to fix a first layer that comes loose.
updated: 2026-12-23
---
**Most of the time it is grease from your fingers. Wash the plate with water and dish soap, dry it and try again before changing any setting.** If it still happens, follow the order below, from most to least common.

## What to try, in order

1. **Clean.** Soap and water remove grease better than alcohol alone. Then hold the plate by its edges.
2. **Level again.** Run automatic leveling with the bed already hot.
3. **Bring the nozzle closer.** The first line should come out slightly flat. If it is round like spaghetti, the nozzle is too far. If it is see-through or scraped, it is too close.
4. **Check the bed temperature.** See the table.
5. **Add contact.** Use a brim, above all on tall parts or parts with a small base.
6. **Slow down.** A slower first layer, with the fan off.

## Bed temperature by material

These are the values the makers' profiles have in Brixell, for smooth or textured PEI plates.

| Material | Kobra 4 | Bambu Lab P1S | Bambu Lab A1 |
|---|---|---|---|
| PLA | 60 °C | 55 °C | 65 °C |
| PETG | 75 °C | 70 °C | 80 °C |
| ABS | 100 °C | 90 °C | 100 °C |

Another plate needs another value. If in doubt, follow what the spool says.

## It sticks at first and comes loose later

That is usually a different problem: the part is shrinking and pulling its corners up. See [warping](/en/guides/warping).

## It sticks too well

PETG can tear pieces off a smooth plate. Use the textured one or a thin layer of glue stick. Let the bed cool before removing the part: many come off on their own.

## In Brixell

When a part has a small base, Brix adds a brim and says why. In advanced mode it is under **Aba e contorno** (brim and skirt). See also [troubleshooting](/en/docs/troubleshooting).
