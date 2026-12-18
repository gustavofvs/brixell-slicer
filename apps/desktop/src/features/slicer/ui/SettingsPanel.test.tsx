import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";

vi.mock("@tauri-apps/api/core", () => ({ isTauri: () => false, invoke: vi.fn() }));

const { SlicerProvider } = await import("../SlicerContext");
const { SettingsPanel } = await import("./SettingsPanel");
const { testSetup } = await import("./fixtures");
const { t } = await import("../../../i18n/pt-BR");
const { settingTexts, strengthLabels } = await import("../../../i18n/settings.pt-BR");

function renderPanel() {
  return render(
    <SlicerProvider setup={testSetup}>
      <SettingsPanel />
    </SlicerProvider>,
  );
}

describe("SettingsPanel", () => {
  it("explains each simple setting and hides advanced ones", () => {
    renderPanel();
    expect(screen.getByText(settingTexts.wall_loops!.what)).toBeInTheDocument();
    expect(screen.queryByText(settingTexts.ironing_type!.label)).not.toBeInTheDocument();
  });

  it("shows advanced settings in advanced mode", async () => {
    const user = userEvent.setup();
    renderPanel();
    await user.click(screen.getByRole("button", { name: t.settings.advanced }));
    expect(screen.getByRole("combobox", { name: settingTexts.ironing_type!.label })).toHaveValue("no ironing");
  });

  it("marks a changed setting and resets it to the preset", async () => {
    const user = userEvent.setup();
    renderPanel();
    const walls = screen.getByRole("textbox", { name: settingTexts.wall_loops!.label });
    await user.clear(walls);
    await user.type(walls, "5{Enter}");
    expect(screen.getByRole("textbox", { name: settingTexts.wall_loops!.label })).toHaveValue("5");
    expect(screen.getByText(t.settings.modified)).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: `${t.settings.reset}: ${settingTexts.wall_loops!.label}` }));
    expect(screen.getByRole("textbox", { name: settingTexts.wall_loops!.label })).toHaveValue("2");
    expect(screen.queryByText(t.settings.modified)).not.toBeInTheDocument();
  });

  it("applies a strength level and highlights it", async () => {
    const user = userEvent.setup();
    renderPanel();
    const standard = screen.getByRole("button", { name: new RegExp(strengthLabels.standard.label) });
    expect(standard).toHaveAttribute("aria-pressed", "true");

    const strong = screen.getByRole("button", { name: new RegExp(strengthLabels.strong.label) });
    await user.click(strong);
    expect(strong).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByRole("textbox", { name: settingTexts.wall_loops!.label })).toHaveValue("4");
  });

  it("lists quality presets from finest to coarsest", () => {
    renderPanel();
    const options = within(screen.getByRole("combobox", { name: t.settings.quality })).getAllByRole("option");
    expect(options.map((o) => o.textContent)).toEqual([
      t.settings.presetLabel("0,12", true),
      t.settings.presetLabel("0,20", false),
    ]);
  });
});
