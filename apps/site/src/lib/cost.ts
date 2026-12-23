/** What a printed part costs, and what to charge for it. Money is in any currency; every part of the sum is explained on the page. */
export interface CostInput {
  grams: number;
  hours: number;
  spool: number;
  watts: number;
  kwh: number;
  printer: number;
  life: number;
  minutes: number;
  wage: number;
  extras: number;
  failures: number;
  profit: number;
  fee: number;
  fixedFee: number;
}
export interface Cost {
  material: number;
  energy: number;
  wear: number;
  work: number;
  failed: number;
  extras: number;
  total: number;
  price: number;
  profit: number;
  fees: number;
}

const share = (percent: number, most: number) => Math.min(most, Math.max(0, percent)) / 100;

export function cost(i: CostInput): Cost {
  const material = (i.grams / 1000) * i.spool;
  const energy = ((i.hours * i.watts) / 1000) * i.kwh;
  const wear = i.life > 0 ? (i.hours * i.printer) / i.life : 0;
  // Of every 100 attempts, `failures` go to the bin: the good ones pay for them.
  const rate = share(i.failures, 90);
  const failed = ((material + energy + wear) * rate) / (1 - rate);
  const work = (i.minutes / 60) * i.wage;
  const total = material + energy + wear + failed + work + i.extras;
  const profit = total * (Math.max(0, i.profit) / 100);
  const fee = share(i.fee, 90);
  // The shop takes its share of the final price, not of the cost.
  const price = (total + profit + i.fixedFee) / (1 - fee);
  return { material, energy, wear, work, failed, extras: i.extras, total, price, profit, fees: price * fee + i.fixedFee };
}
