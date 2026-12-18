import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

vi.mock("@tauri-apps/api/core", () => ({ isTauri: () => false, invoke: vi.fn() }));

const { App } = await import("./App");
const { PRODUCT } = await import("./config/product");
const { t } = await import("./i18n/pt-BR");

describe("App outside the desktop shell", () => {
  it("shows the product name and sets the window title", () => {
    render(<App />);
    expect(screen.getByRole("heading", { level: 1, name: PRODUCT.name })).toBeInTheDocument();
    expect(document.title).toBe(PRODUCT.name);
  });

  it("explains that build info and updates need the installed app", () => {
    render(<App />);
    expect(screen.getByText(t.about.unavailable)).toBeInTheDocument();
    expect(screen.getByText(t.updates.devOnly)).toBeInTheDocument();
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
  });
});
