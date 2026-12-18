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
});
