import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { NumberField } from "./NumberField";

describe("NumberField", () => {
  it("commits on Enter, accepts a comma and clamps to the limits", async () => {
    const user = userEvent.setup();
    const onCommit = vi.fn();
    render(<NumberField label="Escala" value={100} min={1} max={200} onCommit={onCommit} />);
    const box = screen.getByRole("textbox", { name: "Escala" });

    await user.clear(box);
    await user.type(box, "12,5{Enter}");
    expect(onCommit).toHaveBeenLastCalledWith(12.5);

    await user.clear(box);
    await user.type(box, "999{Enter}");
    expect(onCommit).toHaveBeenLastCalledWith(200);
  });

  it("ignores text that is not a number", async () => {
    const user = userEvent.setup();
    const onCommit = vi.fn();
    render(<NumberField label="X" value={10} onCommit={onCommit} />);
    const box = screen.getByRole("textbox", { name: "X" });
    await user.clear(box);
    await user.type(box, "abc");
    await user.tab();
    expect(onCommit).not.toHaveBeenCalled();
    expect(box).toHaveValue("10");
  });

  it("keeps the digits it does not show when only visited", async () => {
    const user = userEvent.setup();
    const onCommit = vi.fn();
    render(<NumberField label="X" value={105.237} digits={1} onCommit={onCommit} />);
    const box = screen.getByRole("textbox", { name: "X" });
    expect(box).toHaveValue("105,2");
    await user.click(box);
    await user.tab();
    expect(onCommit).not.toHaveBeenCalled();
  });

  it.each([
    [10.4, 0, 1, "10"],
    [-0.04, 1, 1, "0"],
    [0.012, 2, 0.001, "0,012"],
    [1.5, 2, 1, "1,5"],
  ])("shows %s as it is", (value, digits, step, text) => {
    render(<NumberField label="X" value={value} digits={digits} step={step} onCommit={() => {}} />);
    expect(screen.getByRole("textbox", { name: "X" })).toHaveValue(text);
  });
});
