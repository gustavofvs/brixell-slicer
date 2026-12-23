---
title: Shifted layers
head: Layer shift in 3D printing: causes and fixes
group: When it goes wrong
description: When a part continues to one side from a certain height, something held the head or the bed. How to find the culprit: a hit, a belt or speed.
updated: 2026-12-23
---
**If the part is right up to a height and then continues entirely to one side, a motor lost steps: something held the head or the bed.** The slicer is almost never to blame. Look at the mechanics first.

## Tell by how it looks

| What you see | Likely cause |
|---|---|
| One step, all at once | The nozzle hit the part, or someone touched it |
| Several steps, always to the same side | A loose belt or pulley |
| Steps at any height, on fast prints | Too much acceleration, or an axis that binds |
| Only on tall, thin parts | The part wobbled and the nozzle caught it |

## What to do

1. **Turn it off and move the head and bed by hand.** It must be smooth all the way. Look for a snagged cable or a bit of plastic on the rail.
2. **Tighten the belts.** They should sound like a low string, with no sag. Follow your printer's manual.
3. **Check the screws of the pulleys** on the motor shafts.
4. **Clean and lubricate** the rails with the product the maker recommends.
5. **Avoid the hit.** Turn on nozzle lift when traveling (*Z hop*) and cool sloped areas better, since they curl up into the way.
6. **Lower the acceleration** as a test. If that fixes it, go back to step 1: the mechanics are at their limit.

## What if the part came loose?

A part that came off the bed is dragged around and ends in a tangle, not in a clean step. In that case read [prints that do not stick](/en/guides/print-not-sticking-to-bed).

## In Brixell

The app adds up the hours printed and tells you when it is time to lubricate, with what the maker recommends for your model.
