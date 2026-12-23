---
title: Strings between parts
head: Stringing in 3D prints: how to get rid of it
group: When it goes wrong
description: Thin strings come from damp filament, a nozzle that is too hot or wrong retraction. Fix them in that order, with tests of a few minutes.
updated: 2026-12-23
---
**Stringing is plastic that oozes from the nozzle while it travels without printing. The causes, from most to least common, are damp filament, high temperature and wrong retraction.** Work in that order.

## 1. Dry the filament

Plastic takes water from the air. In the nozzle the water turns to steam and pushes material out. Signs: popping sounds, a rough surface, and strings on a part that used to come out clean. PETG, TPU and nylon suffer more than PLA.

Dry it in a filament dryer at the temperature the maker gives, and store it sealed with silica gel.

## 2. Lower the temperature

A cooler nozzle oozes less. Go down 5 °C at a time. Stop before the layers get weak. A temperature tower shows the steps in one part.

## 3. Adjust the retraction

Retraction is the pull the motor gives the filament before traveling.

- **Direct drive** (motor on the head, as on Bambu Lab printers and the Kobra 3, 4 and S1): usually under 1 mm.
- **Bowden** (motor far away, with a tube): usually 3 to 6 mm.

Raise it little by little. Too much retraction clogs the nozzle.

## 4. Travel less through the air

Faster travel leaves less time to ooze. Avoiding walls keeps the string inside the part, where nobody sees it.

## It is already printed. Can I fix it?

Yes. A heat gun, passed quickly and from a distance, shrinks thin strings. Do not stop in one spot, or the part melts.

## In Brixell

Temperature and retraction tests are ready under **Filamentos › Calibrar o filamento…** (filaments, calibrate the filament). The guide on [reading each test](/en/docs/calibrate) shows how to find the number. If you tell Brix the part came out with strings, he changes the next one.
