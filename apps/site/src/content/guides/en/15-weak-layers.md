---
title: The part breaks between layers
head: 3D prints breaking between layers: how to make them strong
group: When it goes wrong
description: The direction of the print matters more than infill. Turn the part, raise the temperature and add walls, in that order.
updated: 2026-12-23
---
**A printed part is weaker between one layer and the next. If it breaks in a straight, smooth line, turn it on the bed so the force runs along the layers.** That turn helps more than any infill.

## What works, in order

1. **Turn the part.** Think of a stack of paper: it is easy to separate the sheets and hard to tear them all at once. A hook printed lying down holds far more than one printed standing.
2. **Raise the nozzle 5 to 10 °C**, within the spool's range. Hotter layers bond better.
3. **Lower the fan** for PETG, ABS and ASA. PLA needs it, but not always at full.
4. **Go up to 4 walls.** The force runs through the outside of the part. [Walls and infill](/en/guides/infill) shows what that costs in time.
5. **Dry the filament.** Water leaves bubbles between layers.
6. **Lower the layer height** to half the nozzle or less: 0.2 mm on a 0.4 mm nozzle.

## Which material to use

- **PLA:** stiff, but it snaps all at once and softens in heat.
- **PETG:** gives before it breaks. Good for brackets and everyday parts.
- **ABS and ASA:** stand heat. They need an enclosed printer for the layers to bond.
- **TPU:** bends instead of breaking.

## When it is a defect, not the design

If you can pull layers apart by hand, on any part, the problem is too little heat, a draft or [not enough plastic](/en/guides/under-extrusion).

## Parts that hold people or heavy loads

Do not rely on settings alone. Test first, with a margin, away from people. Home prints have no guaranteed strength.

## In Brixell

Tell Brix the part has to take force. He adds walls and infill and explains why. The direction is still up to you: he does not know which way you will pull.
