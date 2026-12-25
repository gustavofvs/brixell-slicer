# Share print settings

The **Community** tab holds print settings that people with the same printer made and use. This guide goes from an idea to
settings other people can install with one click. You do not need to write code.

## Start from an example

Open **Community** and look for **Examples by Brixell**. There are six, adapted to the printer you have selected:

| Example | For | What does the work |
|---|---|---|
| Strong part | Hooks and brackets | Five walls. The infill only holds them in place |
| Single-wall vase | Vases and lampshades without a lid | One wide wall that rises without a stop |
| Smooth lid | Lids and signs seen from above | The hot nozzle irons the top |
| Quick draft | Checking size and shape | Thick layers and very little inside |
| Parts that fit | Boxes, pins and holes | Slower walls and slightly wider holes |
| Rough skin | Handles and cases | The outer wall shakes and hides the layer lines |

Open one to see each setting it changes, the original value and the reason. **Use now** puts it on your plate, and you can undo it.

We checked these examples by slicing parts with them. They have not been through a real print yet, and the app says so.

## Make yours

1. Choose your printer and filament, and start from an example or from the profile you already print with.
2. In **Prepare**, change **one setting at a time**, and print the same small part before and after. If you change three at once, you will not
   know which one helped.
3. Keep the few changes that made a difference. A short list is easier to trust, and to adapt.
4. Print something real with it, not only a test cube.

## Publish

1. In **Community**, choose **Publish mine**. You need a Brixell account, so that only you can change or take down what is yours.
2. Give it a name that says what it is for: "PETG for outdoor brackets" helps more than "My profile v3".
3. In the description, say what it is good at, which filament and nozzle you tested, and when **not** to use it.

People see your public name, never your e-mail. The model you printed is not sent.

A description could read like this, with your own printer and what you saw:

> For PETG brackets that stay outside. Printed on a Kobra 4 with a 0.4 mm nozzle. The walls are slow, so it takes longer. Do not
> use it for thin decorative parts: they get strings.

You can also choose **Save to a file** in any setup and send the file to someone, with no account.

## Add an example to the app

The examples are in [`resources/community/examples.json`](../resources/community/examples.json). Each one has only the settings it changes:

- `values` are used as they are. The names are the same as in OrcaSlicer profiles.
- `timesNozzle` multiplies the nozzle size, so the same example fits a 0.4 mm and a 0.8 mm nozzle.

A value equal to the one in the printer's own profile is left out, so people only see real changes. The name, the description and the reason
for each setting are in the eight language files, in `apps/desktop/src/i18n` under `community.examples`. Tests check that no text is missing and
that every example is accepted by every printer in the app.
