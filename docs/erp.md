# Connecting an ERP

Brixell Slicer can take print jobs from the program that runs your shop: it gets what was sold, prints it, and says how it went. It is off until you connect one, and the slicer works the same without it.

## For who prints

1. Open **Settings > ERP**, type the address of your ERP and choose the company. The ERP gets the sign-in of your Brixell account, so only connect one you trust.
2. Switch on the printers it may use. The others stay invisible to it.
3. What it sends shows up under **Jobs**, in the title bar.

The computer has to stay on, awake and with the app open. Closing the window ends the connection; jobs already on a printer keep printing and are followed again when the app opens.

Each job says how the empty bed is assured:

| | Starts when |
|---|---|
| Ask | someone presses **Print** in the slicer |
| Person | someone said in the ERP that the bed is empty; that word lasts 20 minutes |
| Camera | the bed check is sure the bed is empty, on a printer where it already found a part |

Nothing starts by itself unless the material and color of the order are loaded, the spool has enough left (when the app tracks it) and the printer is free. When something is missing, the job goes back with the reason.

### It never prints the same job twice

The app writes down that it is about to order a print before it does. If it closes or loses the printer at that moment, it looks for the job on the printer when it comes back. When even the printer cannot tell, the job waits for a person to say what happened. It is never sent again on a guess.

### Projects

The project has to be saved by Brixell Slicer, with one plate and for the same printer model. Slice it before saving: the file then carries the time and the grams, and the ERP can work out the cost.

### Turning a quote into an order

With an ERP connected, the quote window asks "Did the customer say yes?". **Create order in the ERP** sends the name, the colors, the quantity, the price and the date, and the order waits there for someone to check it. The project goes along when it makes a single piece on a single plate, because the ERP prints it once for each piece ordered.

## For who writes an ERP

The contract is open, and any ERP can speak it: [`erp-bridge-v1.schema.json`](../crates/erp-bridge/contract/erp-bridge-v1.schema.json), with an [example of every message](../crates/erp-bridge/contract/examples).

- The app opens a WebSocket to `/v1/ws/agent` with the person's token and the company in `X-Org-ID`, so nothing has to reach into the workshop's network. `GET /v1/me` lists the companies.
- Over the internet the address has to be `https`. Plain `http` is accepted only on the same computer or local network, with a warning.
- The state of a job goes out with a growing number and is repeated until the ERP confirms it, so a lost connection loses nothing.
- A job has one id for its whole life. To print the same thing again, send another id: one that was already seen is not printed.

### Taking quotes (optional)

Two requests, both with the person's token and the company in `X-Org-ID`. An ERP without them answers 404, and the app says that it doesn't take quotes yet.

- `PUT /v1/quotes/{id}` makes an order. The app picks the `id`, a UUID, and sends the same one again when the answer got lost, so the same `id` must answer with the same order. The answer needs a `number`, the order's name for people.

  ```json
  {
    "name": "Fox",
    "label": "Orange and Black",
    "buyer": "",
    "due_at": "2027-01-05T02:59:59.000Z",
    "quantity": 3,
    "price_cents": 10768,
    "currency": "BRL",
    "seconds": 3600
  }
  ```

  `price_cents` is for the whole order, in hundredths of the currency, and `seconds` is the time to print one. To refuse, answer with a 4xx and `{"error": "other_currency"}` when the ERP works in another currency, or any other code for the rest.
- `POST /v1/quotes/{id}/project?name=Fox.3mf` comes next, with the project as the body. If it fails, the order stays.
