import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { t } from "@/i18n";
import { erpApi, forgetErp, type ErpQuote } from "../erp/api";
import { view } from "../erp/testing";
import { ErpOrder } from "./ErpOrder";
import type { Batch } from "./quoteModel";

vi.mock("../slicer/SlicerContext", () => ({ useSlicer: () => ({ state: { setup: null } }) }));

const batch = { made: 1, seconds: 60, plates: { ready: 1, all: 1 }, name: "Fox" } as Batch;
const show = (quantity = 1) => <ErpOrder batch={batch} name="Fox" colors="Orange" quantity={quantity} price={10} days={2} />;
const ids: string[] = [];
const quotes: ErpQuote[] = [];

beforeEach(() => {
  ids.length = quotes.length = 0;
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

function answers(...all: (() => Promise<{ number: string; projectError: null }>)[]) {
  vi.spyOn(erpApi, "orderQuote").mockImplementation((id, quote) => {
    ids.push(id);
    quotes.push(quote);
    return all[ids.length - 1]!();
  });
}
const lost = () => Promise.reject(new Error("erpNetwork"));
const made = () => Promise.resolve({ number: "M7", projectError: null });
const create = async () => fireEvent.click(await screen.findByRole("button", { name: t.quote.erp.create }));

it("is not there without an ERP", () => {
  forgetErp({ view: view({ on: false }) });
  expect(render(show()).container.textContent).toBe("");
});

it("asks for the same order after a lost answer, and for a new one when the quote changed", async () => {
  forgetErp({ view: view() });
  answers(lost, lost, made, made);
  const { rerender } = render(show());
  await create();
  await vi.waitFor(() => expect(screen.getByRole("button", { name: t.quote.erp.create })).toHaveProperty("disabled", false));
  await create();
  await vi.waitFor(() => expect(screen.getByRole("button", { name: t.quote.erp.create })).toHaveProperty("disabled", false));
  expect(ids[1]).toBe(ids[0]);
  rerender(show(2));
  await create();
  await screen.findByText(t.quote.erp.created("M7"));
  expect(ids[2]).not.toBe(ids[0]);
  expect(quotes[2]!.quantity).toBe(2);
  // Another one on purpose is another order.
  fireEvent.click(screen.getByRole("button", { name: t.quote.erp.another }));
  await create();
  await screen.findByText(t.quote.erp.created("M7"));
  expect(ids[3]).not.toBe(ids[2]);
});
