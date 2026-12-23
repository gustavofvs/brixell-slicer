---
title: What a 3D slicer is
head: What is a 3D slicer? What it does, in plain words
group: Start here
description: A slicer turns a 3D model into the instructions a printer follows. How it works, step by step, in plain words.
updated: 2026-12-23
---
**A 3D slicer is the program that cuts a 3D model into thin layers and writes the path the printer's nozzle takes in each one.** Without it the printer cannot use the file. It takes an STL or 3MF and gives back G-code.

## Why it exists

A 3D model only says what shape the part has. The printer needs something else: where to go, how fast, with how much plastic and at what temperature. The slicer translates one into the other. A 5 cm part becomes hundreds of thousands of moves.

## The path of a part

1. **The model.** You download it or draw it. Common formats are STL, 3MF, OBJ and STEP.
2. **The slicer.** You open the model, choose the printer and the filament, and click slice.
3. **The G-code.** The file of instructions. It reaches the printer over the internet, the network or a card.
4. **The print.** The printer follows the G-code line by line, from the bottom up.

## What you decide in the slicer

| Setting | What it changes | A safe start with a 0.4 mm nozzle |
|---|---|---|
| Layer height | Finish and time | 0.2 mm |
| Walls | Strength | 2 to 4 |
| Infill | Strength, weight and time | 15% |
| Supports | Holding up parts in the air | Only when there are parts in the air |
| Temperature | How layers bond | The one on the spool |

These are the numbers in Brixell's standard profile for the Kobra 4. The guides on [layer height](/en/guides/layer-height) and [infill](/en/guides/infill) show what changes in practice.

## Does any slicer work with any printer?

No. It needs the profile of yours: bed size, speed limits and the code the printer expects at the start and the end. Use one that already has it. See [which slicer to use](/en/compare) for your brand.

## Do slicers cost money?

The most used ones are free: Brixell, Bambu Studio, OrcaSlicer, PrusaSlicer and Cura.

## Is a slicer the same as modeling software?

No. Modeling software creates the part, like Tinkercad, Fusion or Blender. The slicer prepares the finished part for printing.

## See one working

On the home page you can [drop a file of yours and slice it in the browser](/en#experimente), with nothing to install. It is the same engine as the app.
