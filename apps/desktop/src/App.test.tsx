import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@tauri-apps/api/core", () => ({ isTauri: () => false, invoke: vi.fn() }));
// jsdom has no WebGL, and the lazy 3D bundle could still be loading when the
// tests end, which fails the whole run on a slow machine.
vi.mock("@/features/slicer/viewport/Viewport", () => ({ Viewport: () => null }));

const { App } = await import("./App");
const { PRODUCT } = await import("./config/product");
const { t } = await import("./i18n");

describe("App outside the desktop shell", () => {
  it("opens the launcher with Ctrl+K and switches the theme from it", async () => {
    const user = userEvent.setup();
    render(<App />);
    await user.keyboard("{Control>}k{/Control}");
    const input = await screen.findByPlaceholderText(t.launcher.placeholder);
    await user.type(input, "tema escuro");
    await user.keyboard("{Enter}");
    expect(document.documentElement.classList.contains("dark")).toBe(true);
    expect(localStorage.getItem("brixell.theme")).toBe("dark");
    expect(screen.queryByPlaceholderText(t.launcher.placeholder)).not.toBeInTheDocument();
  });

  it("keeps the theme and 3D spool style choice from the settings", async () => {
    const user = userEvent.setup();
    render(<App />);
    await user.click(screen.getByRole("button", { name: t.nav.settings }));
    await user.click(await screen.findByRole("radio", { name: new RegExp(t.theme.light) }));
    expect(localStorage.getItem("brixell.theme")).toBe("light");
    expect(document.documentElement.classList.contains("dark")).toBe(false);

    await user.click(screen.getByRole("radio", { name: t.spoolStyle.classic }));
    expect(localStorage.getItem("brixell.spoolStyle")).toBe("classic");
  });

  beforeEach(() => {
    localStorage.clear();
  });

  it("opens on the home screen and sets the window title", () => {
    render(<App />);
    expect(document.title).toBe(PRODUCT.name);
    expect(screen.getByRole("heading", { level: 1, name: t.home.question })).toBeInTheDocument();
    expect(screen.getByText(t.plate.desktopOnly)).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: t.nav.home })).toHaveAttribute("aria-selected", "true");
    expect(screen.getByRole("tab", { name: t.nav.preview })).toBeDisabled();
  });

  it("lists recent files from this computer", () => {
    localStorage.setItem("brixell.recent", JSON.stringify([{ path: "/p/suporte.stl", name: "suporte.stl", openedAt: 1 }]));
    render(<App />);
    expect(screen.getByText("suporte.stl")).toBeInTheDocument();
  });

  it("moves to the prepare screen and opens the printer quick menu", async () => {
    const user = userEvent.setup();
    render(<App />);
    await user.click(screen.getByRole("tab", { name: t.nav.prepare }));
    expect(screen.getByRole("tab", { name: t.nav.prepare })).toHaveAttribute("aria-selected", "true");

    await user.click(screen.getByRole("button", { name: t.printer.quickMenu.open }));
    // The sidebar has a tab of the same name.
    const filaments = await screen.findByText(t.printer.quickMenu.filamentsTitle, { ignore: "[role=tab] *" });
    await user.click(filaments);
    expect(screen.getByRole("tab", { name: t.nav.printer })).toHaveAttribute("aria-selected", "true");

    await user.click(screen.getByRole("button", { name: t.language.title }));
    expect(await screen.findByText("Português (Brasil)")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "English" })).toHaveAttribute("aria-pressed", "false");
  });

  it("opens and closes the settings with version and update info", async () => {
    const user = userEvent.setup();
    render(<App />);
    await user.click(screen.getByRole("button", { name: t.nav.settings }));
    expect(await screen.findByRole("dialog", { name: t.appSettings.title })).toBeInTheDocument();
    await user.click(screen.getByRole("tab", { name: t.appSettings.sections.about }));
    expect(screen.getByText(t.about.unavailable)).toBeInTheDocument();
    expect(screen.getByText(t.updates.devOnly)).toBeInTheDocument();
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });
});
