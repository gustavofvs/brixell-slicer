import { describe, expect, it } from "vitest";
import { placeCard } from "./placement";

const screen = { width: 1280, height: 800 };
const card = { width: 340, height: 200 };
const rest = { left: 320, top: 100, width: 960, height: 700 };
const place = (left: number, top: number, width: number, height: number) => placeCard({ left, top, width, height }, card, screen, 80, rest);

describe("placeCard", () => {
  it("goes to the right of a sidebar block and stays on screen", () => {
    const at = place(20, 600, 300, 180);
    expect(at.x).toBe(338);
    expect(at.y + card.height).toBeLessThanOrEqual(800);
  });

  it("goes to the left of something at the right edge", () => {
    expect(place(1200, 110, 60, 680).x).toBe(1200 - 18 - 340);
  });

  it("goes under a tab in the middle of the title bar, with room for Brix", () => {
    const at = placeCard({ left: 500, top: 10, width: 280, height: 40 }, { width: 520, height: 200 }, screen, 80, rest);
    expect(at.y).toBe(50 + 18 + 80);
  });

  it("lines up with either end of a tall target, so the plate stays in sight", () => {
    const tall = { left: 1200, top: 110, width: 60, height: 600 };
    expect(placeCard(tall, card, screen, 80, rest, "start").y).toBe(190);
    expect(placeCard(tall, card, screen, 80, rest, "end").y).toBe(510);
  });

  it("rests beside the sidebar without a target or without room", () => {
    const free = placeCard(null, card, screen, 80, rest);
    expect(free.x).toBe(320 + 18);
    expect(place(0, 0, 1280, 800)).toEqual(free);
  });
});
