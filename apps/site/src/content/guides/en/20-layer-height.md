---
title: Layer height: how much time it saves
head: Layer height in 3D printing: time vs quality
group: Settings, with numbers
description: We measured the same part at 0.28, 0.20, 0.12 and 0.08 mm. See the time of each and when a thin layer is worth it.
updated: 2026-12-23
---
**With a 0.4 mm nozzle, use 0.2 mm for almost everything. A 0.08 mm layer took two to three times as long in our tests, and the difference only shows on gentle curves.**

## What we measured

We sliced two parts in Brixell's engine with the standard Anycubic Kobra 4 profile, PLA and a 0.4 mm nozzle. Each height used its own profile, with its own speeds. The time is the slicer's estimate, without heating or leveling.

| Height | Benchy (6 cm) | Weight | 80 × 60 × 40 mm box | Weight |
|---|---|---|---|---|
| 0.28 mm | 34 min | 11.9 g | 1 h 17 min | 55 g |
| **0.20 mm** | **44 min** | **11.4 g** | **1 h 20 min** | **54 g** |
| 0.12 mm | 1 h 07 min | 11.0 g | 2 h 04 min | 53 g |
| 0.08 mm | 1 h 38 min | 10.8 g | 4 h 01 min | 52 g |

Two surprises:

- **Weight barely changes.** Thin layers cost time, not plastic.
- **0.28 mm is not always worth it.** On the box it saved only 3 minutes. The nozzle was already at the limit of what it can melt, so the thick layer was printed more slowly.

## Which one to use

- **0.28 mm:** small parts with a lot of outline, size tests, things nobody will look at closely.
- **0.20 mm:** the standard. Good finish and good strength.
- **0.12 mm:** faces, small letters, gently curved tops.
- **0.08 mm:** miniatures and display pieces.

## The nozzle rule

The layer should be between a quarter and three quarters of the nozzle. For 0.4 mm, that is 0.1 to 0.3 mm. 0.08 mm is below it: it works, but asks for a well adjusted bed and nozzle.

## Straight walls do not improve with thin layers

Steps show where the surface slopes. On a cube, 0.2 and 0.12 mm look almost the same from a distance. First check whether your part has curves on top. Many slicers, Brixell included, also have **variable layer height**, which uses thin layers only where there is a curve.

## Repeat it with your part

The result depends on the shape. [Drop your file on the home page](/en#experimente) and change the quality: the time of each shows right away. Then see [what to charge](/en/calculator).
