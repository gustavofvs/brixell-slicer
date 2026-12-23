import { expect, it } from "vitest";
import { stepFrom, TOUR } from "./tourSteps";

const at = (id: string) => TOUR.findIndex((s) => s.id === id);

it("skips what has nothing to show", () => {
  expect(stepFrom(at("name"), 1, { part: false, slice: false })).toBe(at("filaments"));
  expect(stepFrom(at("process"), 1, { part: false, slice: false })).toBe(at("printer"));
  expect(stepFrom(at("slice"), 1, { part: true, slice: false })).toBe(at("printer"));
  expect(stepFrom(at("printer"), -1, { part: true, slice: true })).toBe(at("send"));
});

it("stays at the ends", () => {
  expect(stepFrom(0, -1, { part: true, slice: true })).toBe(0);
  expect(stepFrom(TOUR.length - 1, 1, { part: true, slice: true })).toBe(TOUR.length - 1);
});
