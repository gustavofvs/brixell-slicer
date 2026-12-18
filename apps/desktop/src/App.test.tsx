import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";

vi.mock("@tauri-apps/api/core", () => ({ isTauri: () => false, invoke: vi.fn() }));

const { App } = await import("./App");
const { PRODUCT } = await import("./config/product");
const { t } = await import("./i18n/pt-BR");

describe("App outside the desktop shell", () => {
  it("shows the product name, sets the window title and explains it needs the app", () => {
    render(<App />);
    expect(screen.getByRole("heading", { level: 1, name: PRODUCT.name })).toBeInTheDocument();
    expect(document.title).toBe(PRODUCT.name);
    expect(screen.getByText(t.slicer.desktopOnly)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: t.slicer.open })).toBeDisabled();
  });

  it("opens and closes the settings with version and update info", async () => {
    const user = userEvent.setup();
    render(<App />);
    await user.click(screen.getByRole("button", { name: t.slicer.settingsButton }));
    expect(screen.getByRole("dialog", { name: t.appSettings.title })).toBeInTheDocument();
    expect(screen.getByText(t.about.unavailable)).toBeInTheDocument();
    expect(screen.getByText(t.updates.devOnly)).toBeInTheDocument();
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });
});
