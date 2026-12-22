import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { TooltipProvider } from "@/components/ui/tooltip";
import { t } from "@/i18n/pt-BR";
import type { CatalogSummary } from "../types";
import { ModelCard } from "./ModelCard";

const summary = {
  id: 7,
  title: "Vaso",
  creator: "ana",
  thumbnailUrl: "",
  fileCount: 1,
  makeCount: 12_500,
  isFavorite: true,
  isCachedOffline: false,
  license: { commercialAllowed: true },
} as unknown as CatalogSummary;

function setup(over: Partial<CatalogSummary> = {}, importing = false) {
  const on = { onOpen: vi.fn(), onToggleBatch: vi.fn(), onToggleFavorite: vi.fn(), onToggleQueue: vi.fn(), onImport: vi.fn() };
  render(
    <TooltipProvider>
      <ModelCard summary={{ ...summary, ...over }} inQueue={false} importing={importing} {...on} />
    </TooltipProvider>,
  );
  return { on, user: userEvent.setup() };
}

describe("ModelCard", () => {
  it("puts a single file straight on the plate", async () => {
    const { on, user } = setup();
    await user.click(screen.getByRole("button", { name: `${t.home.stripOpenOnPlate}: Vaso` }));
    expect(on.onImport).toHaveBeenCalledOnce();
    expect(on.onOpen).not.toHaveBeenCalled();
  });

  it("opens the detail when there are several files to choose from", async () => {
    const { on, user } = setup({ fileCount: 42 });
    await user.click(screen.getByRole("button", { name: `${t.hub.card.chooseFiles(42)}: Vaso` }));
    expect(on.onOpen).toHaveBeenCalledWith(7);
    expect(on.onImport).not.toHaveBeenCalled();
  });

  it("exposes favorite and queue as pressed states and blocks a second import", async () => {
    const { on, user } = setup({}, true);
    expect(screen.getByRole("button", { name: `${t.hub.card.unfavorite}: Vaso` })).toHaveAttribute("aria-pressed", "true");
    await user.click(screen.getByRole("button", { name: `${t.hub.card.queue}: Vaso` }));
    expect(on.onToggleQueue).toHaveBeenCalledOnce();
    expect(screen.getByRole("button", { name: `${t.home.stripOpenOnPlate}: Vaso` })).toBeDisabled();
  });
});
