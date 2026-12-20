import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { ConfirmHost, confirm } from "./confirm";

describe("confirm", () => {
  it("shows the question and answers with the button pressed", async () => {
    render(<ConfirmHost />);
    let answer: Promise<"save" | "discard" | null>;
    act(() => {
      answer = confirm({
        title: "Salvar?",
        description: "Há mudanças.",
        choices: [
          { id: "discard", label: "Não salvar" },
          { id: "save", label: "Salvar" },
        ],
      });
    });
    expect(await screen.findByText("Salvar?")).toBeTruthy();
    await userEvent.click(screen.getByRole("button", { name: "Não salvar" }));
    await expect(answer!).resolves.toBe("discard");
  });

  it("answers null when closed with Escape", async () => {
    render(<ConfirmHost />);
    let answer: Promise<string | null>;
    act(() => {
      answer = confirm({ title: "Excluir?", choices: [{ id: "ok", label: "Excluir" }] });
    });
    await screen.findByText("Excluir?");
    await userEvent.keyboard("{Escape}");
    await expect(answer!).resolves.toBeNull();
  });
});
