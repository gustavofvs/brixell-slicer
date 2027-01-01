import { beforeEach, expect, it } from "vitest";
import { setCurrency, toPayable } from "@/lib/currency";
import { costOf } from "../slicer/cost";
import { wrap } from "./card";
import { orderOf, printsOne } from "./order";
import { accountOf, cardOf, colorName, daysFor, loadTaste, messageOf, saveTaste } from "./quoteModel";

const taste = { labour: 5, packaging: 3, profit: 100, hoursPerDay: 10, slackDays: 2 };

beforeEach(() => localStorage.clear());

it("matches the account made by hand", () => {
  // 100 g at 100 a kilo, 10 h of a 150 W printer at 1 a kWh, 3000 over 3000 h, one print in ten lost.
  const cost = costOf({ gramsPerFilament: [100], printSeconds: 36000 }, { pricePerKg: [100], printerWatts: 150, energyPriceKwh: 1, printerPrice: 3000, printerLifetimeHours: 3000, failureRate: 0.1 }).total;
  // (10 + 1.50 + 10) / 0.9
  expect(cost).toBe(23.89);
  // That plate makes 2 pieces and the order is of 3: 35.84 printing + 15 labour + 3 box = 53.84; doubled, 107.68.
  expect(accountOf({ cost, made: 2, perSet: 1 }, 3, taste)).toEqual({ printing: 35.84, labour: 15, packaging: 3, cost: 53.84, profit: 53.84, price: 107.68 });
  // Six different names sold together are six pieces to clean.
  expect(accountOf({ cost, made: 1, perSet: 6 }, 2, taste).labour).toBe(60);
});

it("asks for whole yen and keeps the last cent", () => {
  expect(toPayable(1.005, "BRL")).toBe(1.01);
  expect(toPayable(1234.5, "JPY")).toBe(1235);
  setCurrency("JPY");
  expect(accountOf({ cost: 100.4, made: 1, perSet: 1 }, 1, { labour: 0, packaging: 0, profit: 50 }).price).toBe(150);
});

it("counts the days the printer needs, and the slack", () => {
  // 3 h each: 9 h fit in a day of 10, 12 h take two.
  expect(daysFor({ seconds: 10800, made: 1 }, 3, taste)).toBe(3);
  expect(daysFor({ seconds: 10800, made: 1 }, 4, taste)).toBe(4);
  // Exactly one day is one day, and the smallest order still takes one.
  expect(daysFor({ seconds: 36000, made: 1 }, 1, taste)).toBe(3);
  expect(daysFor({ seconds: 60, made: 1 }, 1, { ...taste, slackDays: 0 })).toBe(1);
});

it("names a filament by the closest color", () => {
  expect(colorName("#000000")).toBe("black");
  expect(colorName("#ffffff")).toBe("white");
  expect(colorName("#ff6a13")).toBe("orange");
  expect(colorName("#0a2989")).toBe("blue");
});

it("tells the buyer the price and never what it cost", () => {
  const card = cardOf(
    { perSet: 1 },
    { name: "Chaveiro", size: "5 × 5 × 1 cm", material: "PETG", colors: "Preto", swatches: ["#000000"], quantity: 3, price: 107.68, days: 4 },
    { validDays: 7, note: "", shop: "Loja", logo: null },
  );
  const text = messageOf(card).replaceAll("\u00a0", " ");
  expect(text).toContain("*Chaveiro*");
  expect(text).toContain("*R$ 107,68* (R$ 35,89 cada)");
  expect(text).toContain("3 peças");
  expect(text).toContain("4 dias");
  expect(text).not.toContain("53,84");
  expect(Object.keys(card)).not.toContain("cost");
});

it("keeps how the person sells, and forgets what makes no sense", () => {
  saveTaste({ ...loadTaste(), labour: 4, shop: "Loja", costsChecked: true });
  expect(loadTaste()).toMatchObject({ labour: 4, shop: "Loja", costsChecked: true });
  localStorage.setItem("brixell.quote", JSON.stringify({ labour: -1, hoursPerDay: 0, logo: "https://x", profit: "a lot" }));
  expect(loadTaste()).toMatchObject({ labour: 0, hoursPerDay: 1, logo: null, profit: 100 });
});

it("breaks long names into lines and says when something was left out", () => {
  const width = (s: string) => s.length;
  expect(wrap(width, "Topo de bolo da Ana", 12, 2)).toEqual(["Topo de bolo", "da Ana"]);
  expect(wrap(width, "a ".repeat(40), 10, 2)[1]).toMatch(/…$/);
  expect(wrap(width, "x".repeat(60), 20, 3).every((l) => l.length <= 20)).toBe(true);
  expect(wrap(width, "", 10, 2)).toEqual([]);
});

it("becomes an order: the whole price, one piece's time, due at the end of the day", () => {
  const now = new Date(2027, 0, 30, 9);
  const order = orderOf({ seconds: 7200, made: 2 }, { name: " Fox ", colors: "Orange", buyer: "", quantity: 3, price: 107.68, days: 3, currency: "BRL" }, now);
  expect(order).toEqual({ name: "Fox", label: "Orange", buyer: "", due_at: new Date(2027, 1, 2, 23, 59, 59).toISOString(), quantity: 3, price_cents: 10768, currency: "BRL", seconds: 3600 });
  // The ERP prints the project once for each one ordered.
  expect(printsOne({ made: 1, plates: { ready: 1, all: 1 } })).toBe(true);
  expect(printsOne({ made: 2, plates: { ready: 1, all: 1 } })).toBe(false);
  expect(printsOne({ made: 1, plates: { ready: 1, all: 2 } })).toBe(false);
});
