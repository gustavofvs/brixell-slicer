---
title: Not enough plastic (under-extrusion)
head: Under-extrusion: gaps and thin lines in 3D prints
group: When it goes wrong
description: Thin lines, holes and walls that do not touch: the nozzle is giving less plastic than it should. From clogs to flow settings.
updated: 2026-12-23
---
**Under-extrusion means less plastic comes out than the slicer asked for. You see separate lines, holes on top and walls that do not touch.** There is almost always a tight spot in the filament's path, or more speed than the nozzle can melt.

## Start here

1. **Does the spool turn freely?** A knot or a stuck spool is enough to cause gaps.
2. **Is the nozzle clean?** Heat it and push the filament by hand. It should fall straight. If it curls or comes in spurts, there is a clog.
3. **Does the motor click?** Clicking means it tries to push and cannot.
4. **Do the gaps appear only in fast areas?** Then the nozzle cannot melt fast enough.

## The limit of the nozzle

Every nozzle melts a maximum amount per second. The slicer must respect that number, called **maximum volumetric speed**. The sum is:

**line width × layer height × speed = volume per second**

A 0.42 mm line, in a 0.2 mm layer, at 200 mm/s, asks for 16.8 mm³/s. The makers' common PLA profiles limit it to between 12 and 15 mm³/s. PETG is usually between 8 and 12, and TPU around 3.

If you are over the limit there are three ways out: less speed, a thinner layer or a hotter nozzle.

## When to touch the flow

Only after the rest. With a clear path and the right speed, run the flow test and add the result to the filament. Changing flow to hide a clog makes the next part worse.

## Holes only on top?

There may be too few layers up there. Use 5 top layers at a height of 0.2 mm, or raise the [infill](/en/guides/infill) so the lid has something to rest on.

## In Brixell

The limit is already in each filament's profile, and the engine slows down on its own to stay under it. The flow and maximum speed tests are in [calibrate](/en/docs/calibrate).
