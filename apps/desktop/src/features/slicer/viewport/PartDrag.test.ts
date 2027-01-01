import { describe, expect, it } from "vitest";
import type { PlateObject } from "../state";
import { landing, type Scene } from "./PartDrag";

const part = (id: number, x: number, y: number) =>
  ({ id, placement: { x, y, rotation: [0, 0, 0], scale: 1 }, footprint: { minX: -10, maxX: 10, minY: -10, maxY: 10, lift: 0, height: 20 } }) as unknown as PlateObject;

// 200 mm plates 60 mm apart: the second is to the right of the first, the third (or the new one) in front of it.
const scene: Scene = { plates: [[part(1, 100, 100), part(2, 50, 100)], []], names: [], open: 0, bed: [200, 200], selection: [] };

describe("where a dragged part lands", () => {
  it("stays on its own plate", () => {
    expect(landing(scene, 0, [1], { x: 20, y: -5 })).toEqual({ plate: 0, spots: { 1: { x: 120, y: 95 } } });
  });

  it("lands on another plate, in that plate's millimetres", () => {
    expect(landing(scene, 0, [1], { x: 270, y: 10 })).toEqual({ plate: 1, spots: { 1: { x: 110, y: 110 } } });
  });

  it("lands on the spot of a new plate", () => {
    expect(landing(scene, 0, [1], { x: 0, y: -260 })).toEqual({ plate: 2, spots: { 1: { x: 100, y: 100 } } });
  });

  it("goes all the way in when let go over the edge", () => {
    expect(landing(scene, 0, [1], { x: 165, y: 0 })).toEqual({ plate: 1, spots: { 1: { x: 10, y: 100 } } });
  });

  it("keeps several parts as they were to each other", () => {
    const { plate, spots } = landing(scene, 0, [1, 2], { x: 200, y: 0 });
    expect(plate).toBe(1);
    expect(spots[2]!.x).toBe(10);
    expect(spots[1]!.x - spots[2]!.x).toBe(50);
  });

  it("is on no plate between two", () => {
    expect(landing(scene, 0, [1], { x: 130, y: 0 }).plate).toBeNull();
  });
});
