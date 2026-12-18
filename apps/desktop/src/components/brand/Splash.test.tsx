import { act, fireEvent, render } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { MARK_PIECES } from "./markPaths";
import { Splash } from "./Splash";

describe("Splash", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("renders only the traced and filled logo over the default background without any text", () => {
    const { container } = render(<Splash onDone={vi.fn()} />);
    const overlay = container.firstElementChild;

    expect(overlay).toHaveClass("bg-background", "text-foreground");
    expect(container.textContent?.trim()).toBe("");
    expect(container.querySelectorAll('svg path[pathLength="1"]')).toHaveLength(MARK_PIECES.length);
    expect(container.querySelector("#splash-mark")).toBeInTheDocument();
    expect(container.querySelector("#splash-fill-clip")).toBeInTheDocument();
  });

  it("skips and calls onDone once when the user presses a key or clicks", () => {
    vi.useFakeTimers();
    const onDone = vi.fn();
    render(<Splash onDone={onDone} />);

    act(() => {
      fireEvent.keyDown(window, { key: "Escape" });
      fireEvent.pointerDown(window);
    });

    act(() => {
      vi.advanceTimersByTime(900);
    });

    expect(onDone).toHaveBeenCalledTimes(1);
  });

  it("auto-completes and calls onDone after trace, fill, shine, and expand", () => {
    vi.useFakeTimers();
    const onDone = vi.fn();
    render(<Splash onDone={onDone} />);

    act(() => {
      vi.advanceTimersByTime(2220);
    });
    expect(onDone).not.toHaveBeenCalled();

    act(() => {
      vi.advanceTimersByTime(900);
    });
    expect(onDone).toHaveBeenCalledTimes(1);
  });
});
