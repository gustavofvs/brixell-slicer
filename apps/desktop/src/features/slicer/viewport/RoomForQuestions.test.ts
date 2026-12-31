import { expect, it } from "vitest";
import { lift } from "./RoomForQuestions";

it("clears the card on a small window, moves nothing on a tall one, and never loses the part", () => {
  const middle = (h: number) => h / 2 - lift(h);
  expect(middle(694)).toBeLessThanOrEqual(694 - 415);
  expect(lift(1200)).toBe(0);
  expect(middle(400)).toBeGreaterThan(50);
});
