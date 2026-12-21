import { act, render, screen, waitFor } from "@testing-library/react";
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
      answer = confirm({
        tone: "danger",
        title: "Excluir?",
        choices: [{ id: "ok", label: "Excluir" }],
      });
    });
    await screen.findByText("Excluir?");
    await userEvent.keyboard("{Escape}");
    await expect(answer!).resolves.toBeNull();
  });

  it("renders stacked picker choices with hints and badges and resolves the picked id", async () => {
    const user = userEvent.setup();
    render(<ConfirmHost />);

    let result: string | null | undefined;
    act(() => {
      void confirm({
        tone: "info",
        layout: "stack",
        title: "Em qual projeto importar o modelo?",
        description: "Escolha um projeto aberto ou crie uma nova aba.",
        choices: [
          { id: "tab:1", label: "Projeto 1", hint: "2 peças na mesa", badge: "Aba ativa", variant: "outline" },
          { id: "__new__", label: "Novo projeto (nova aba)", hint: "Abre uma mesa limpa", variant: "default" },
          { id: "__cancel__", label: "Cancelar", variant: "ghost" },
        ],
      }).then((v) => {
        result = v;
      });
    });

    expect(await screen.findByText("Em qual projeto importar o modelo?")).toBeInTheDocument();
    expect(screen.getByText("2 peças na mesa")).toBeInTheDocument();
    expect(screen.getByText("Aba ativa")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: /Projeto 1/ }));
    await waitFor(() => expect(result).toBe("tab:1"));
  });
});
