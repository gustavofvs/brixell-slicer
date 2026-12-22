import { render } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { BrixGesture } from "../brixMotion";
import { onBrixSignal } from "../brixSignals";
import { initialState, type PlateObject, type SlicerState } from "../state";

const shared: { state: SlicerState; activeProjectTabId: string } = { state: initialState(), activeProjectTabId: "a" };
vi.mock("../SlicerContext", () => ({ useSlicer: () => ({ ...shared, dispatch: vi.fn(), actions: {} }) }));
vi.mock("./BrixModel", () => ({ BrixModel: () => null }));

const { Assistant } = await import("./Assistant");

const slicing = { status: "slicing", startedAt: 0 } as SlicerState["slice"];
const done = { status: "done", result: {}, stale: false } as unknown as SlicerState["slice"];
const cube = { id: 1, name: "cube" } as PlateObject;

describe("Brix on the plate", () => {
  let heard: BrixGesture[];
  beforeEach(() => {
    heard = [];
    shared.activeProjectTabId = "a";
    // No setup: the advisor has nothing to say about these bare parts.
    shared.state = { ...initialState(), setup: null };
    return onBrixSignal((g) => heard.push(g));
  });

  it("cheers when a slice finishes and stays quiet when it is cancelled", () => {
    const { rerender } = render(<Assistant />);
    shared.state = { ...shared.state, slice: slicing };
    rerender(<Assistant />);
    shared.state = { ...shared.state, slice: { status: "idle" } };
    rerender(<Assistant />);
    expect(heard).toEqual([]);
    shared.state = { ...shared.state, slice: slicing };
    rerender(<Assistant />);
    shared.state = { ...shared.state, slice: done };
    rerender(<Assistant />);
    expect(heard).toEqual(["cheer"]);
  });

  it("hops for a new part, not for another project with more parts", () => {
    const { rerender } = render(<Assistant />);
    shared.state = { ...shared.state, objects: [cube] };
    rerender(<Assistant />);
    expect(heard).toEqual(["hop"]);
    shared.activeProjectTabId = "b";
    shared.state = { ...shared.state, objects: [cube, { ...cube, id: 2 }] };
    rerender(<Assistant />);
    expect(heard).toEqual(["hop"]);
  });
});
