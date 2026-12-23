---
title: Part orientation and supports
head: 3D printing supports: when to use and how to avoid them
group: Settings, with numbers
description: Up to 45 degrees a part holds itself. How to turn it to spend less support, with a measured example.
updated: 2026-12-23
---
**A wall leaning up to about 45 degrees holds itself. Beyond that, or where parts start in mid-air, you need supports.** Before turning supports on, try turning the part: it is free and leaves a cleaner surface.

## What the wrong position costs

The same Benchy, in Brixell's engine, with the Kobra 4's 0.2 mm profile and PLA:

| Position | Supports | Time | Plastic |
|---|---|---|---|
| Upright, as designed | None | 44 min | 11.4 g |
| Upright | Tree, on without need | 48 min | 12.2 g |
| Turned 90 degrees | Tree, needed | 52 min | 12.6 g |

The Benchy was designed to print without supports. Turning them on "just in case" cost time and left marks to sand.

## How to choose the position

1. **Largest flat face down.** It sticks better and needs less support.
2. **Nice side up or to the side.** The side that touches the support comes out rough.
3. **Force along the layers.** See [parts that break between layers](/en/guides/weak-layers).
4. **A bridge instead of a support.** A straight gap between two rests prints in the air, up to about 5 cm with good cooling.

## Normal or tree supports

- **Tree:** branches that go around the part. Fewer marks, good for figures.
- **Normal:** straight columns. Good for wide, flat ceilings.

## The support will not come off

Raise the distance between support and part to a full layer. If it falls off by itself or the ceiling droops, lower it. PETG sticks to itself more than PLA and needs a little more room.

## In Brixell

The part shows in color which areas need holding up. The guide on [supports](/en/docs/supports) teaches you to paint where you want them and where you do not. There is also the official plugin **Imprimir sem suporte** (print without supports), which changes how sloped layers are drawn.
