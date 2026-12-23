---
title: Calibrate the filament
group: Better prints
description: Five tests that show the right numbers for your spool.
---
Two spools of the same brand can need different numbers. Calibration prints a test part, and you read the result on it.

Open **Filamentos › Calibrar o filamento…**, choose the test and click **Colocar na mesa** (Put on the plate). Slice that plate with only the test on it.

## Temperature

A tower with one block per temperature. Pick the nicest block: fewest strings and a smooth sloped tip. **Start with this one.**

## Flow

Several tiles, each with its own flow. Pick the one with the smoothest top, with no gaps and no excess. Add its number to the filament's flow: +5 means flow × 1.05.

## Pressure advance

A hollow tower. The value rises with every millimeter. Find the height where the corners are sharpest.

**Value = start + (height in mm × step)**

## Retraction

Two columns. Retraction grows with the height. Find where the strings between them disappear.

**Retraction = start + ((height − 1 mm) × step)**

## Top speed

A single-wall tower that gets faster. Where the wall starts to fail is the limit of the nozzle.

**Maximum flow = start + (height in mm × step)**, in mm³/s

## Keep the numbers

Put them in the filament's profile and save it under your own name.
