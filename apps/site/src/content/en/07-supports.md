---
title: Supports, and how to avoid them
group: Prepare the part
description: When a part needs a prop, and how to print overhangs without one.
---
A printer can only lay plastic on top of something. When a piece starts in the air, it needs a prop.

## Try rotating first

Often the part needs no supports in another position. Brix tells you how much of it hangs in the air and how far that drops if you rotate it. **Orientar sozinho** (Auto-orient) does it for you.

## Turn on supports

- **Onde precisar** (where needed): only under the overhangs, starting from the plate.
- **Em tudo** (everywhere): also resting on the part itself.

In advanced mode you choose between normal and tree supports, the gap to the part and much more.

## Paint supports

In the **Pintar** (Paint) tool, the **Suporte** (Support) channel forces or forbids supports exactly where you brush.

## Print without supports

This is an official [plugin](/en/docs/plugins) that comes with the app. Overhangs are made of slow arcs, each one stuck to the one before, with the fan at full speed. There is nothing to remove afterwards.

- It takes longer, and the underside shows marks.
- It cannot print something that starts in mid air with **nothing beside it** to hold on to. The app warns you and shows the layer.

> This mode has not been confirmed with a real print yet. Start with a small part.
