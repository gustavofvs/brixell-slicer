import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@tauri-apps/api/core", () => ({ isTauri: () => false, invoke: vi.fn() }));

const { SlicerProvider } = await import("../../SlicerContext");
const { TooltipProvider } = await import("@/components/ui/tooltip");
const { ProcessSection } = await import("./ProcessSection");
const { testSetup } = await import("../fixtures");
const { t } = await import("../../../../i18n");
const { settingTexts, strengthLabels, settingPageLabels } = await import("../../../../i18n");

function renderPanel() {
  return render(
    <SlicerProvider setup={testSetup} initialView="prepare">
      <TooltipProvider>
        <ProcessSection />
      </TooltipProvider>
    </SlicerProvider>,
  );
}

describe("ProcessSection", () => {
  beforeEach(() => localStorage.clear());

  it("simple mode has choices only, no number boxes", () => {
    renderPanel();
    expect(screen.queryAllByRole("textbox")).toHaveLength(0);
    expect(screen.getByRole("radio", { name: new RegExp(t.simple.qualityLevels.standard!.label) })).toHaveAttribute(
      "aria-checked",
      "true",
    );
    expect(screen.getByRole("radio", { name: new RegExp(strengthLabels.standard.label) })).toHaveAttribute("aria-checked", "true");
  });

  it("the extreme preset explains its strength until one is chosen by hand", async () => {
    const user = userEvent.setup();
    const extreme = { ...testSetup.processes[0]!, name: "0.20mm Extreme", values: { ...testSetup.processes[0]!.values, wall_loops: 3, sparse_infill_density: 10 } };
    render(
      <SlicerProvider setup={{ ...testSetup, processes: [...testSetup.processes, extreme] }} initialView="prepare">
        <TooltipProvider>
          <ProcessSection />
        </TooltipProvider>
      </SlicerProvider>,
    );
    await user.click(screen.getByRole("radio", { name: new RegExp(t.simple.qualityLevels.extreme!.label) }));
    expect(screen.getByText(t.simple.extremeStrength)).toBeInTheDocument();
    expect(screen.queryByText(t.simple.custom)).not.toBeInTheDocument();
    await user.click(screen.getByRole("radio", { name: new RegExp(strengthLabels.strong.label) }));
    expect(screen.queryByText(t.simple.extremeStrength)).not.toBeInTheDocument();
  });

  it("does not call the maker's own preset customised", async () => {
    const user = userEvent.setup();
    const maker = { ...testSetup.processes[0]!, values: { ...testSetup.processes[0]!.values, sparse_infill_density: 13 } };
    render(
      <SlicerProvider setup={{ ...testSetup, processes: [maker] }} initialView="prepare">
        <TooltipProvider>
          <ProcessSection />
        </TooltipProvider>
      </SlicerProvider>,
    );
    expect(screen.getAllByText(t.simple.makers).length).toBeGreaterThan(0);
    expect(screen.queryByText(t.simple.custom)).not.toBeInTheDocument();
    await user.click(screen.getByRole("radio", { name: new RegExp(strengthLabels.strong.label) }));
    expect(screen.getByRole("radio", { name: new RegExp(strengthLabels.strong.label) })).toHaveAttribute("aria-checked", "true");
  });

  it("search finds a setting in any tab, ignoring accents", async () => {
    const user = userEvent.setup();
    renderPanel();
    await user.click(screen.getByRole("switch", { name: t.sidebar.advancedSwitch }));
    await user.click(screen.getByRole("button", { name: t.sidebar.findSetting }));
    await user.type(screen.getByRole("searchbox", { name: t.sidebar.searchSettings }), "parede");
    expect(screen.getByRole("textbox", { name: settingTexts.wall_loops!.label })).toBeInTheDocument();
    expect(screen.queryByRole("tab", { name: settingPageLabels.strength })).not.toBeInTheDocument();
    await user.clear(screen.getByRole("searchbox", { name: t.sidebar.searchSettings }));
    await user.type(screen.getByRole("searchbox", { name: t.sidebar.searchSettings }), "zzz");
    expect(screen.getByText(t.sidebar.noSettingFound)).toBeInTheDocument();
  });

  it("shows the strength title once", () => {
    renderPanel();
    expect(screen.getAllByText(t.simple.strength)).toHaveLength(1);
  });

  it("a strength choice changes the numbers seen in advanced mode", async () => {
    const user = userEvent.setup();
    renderPanel();
    await user.click(screen.getByRole("radio", { name: new RegExp(strengthLabels.strong.label) }));
    await user.click(screen.getByRole("switch", { name: t.sidebar.advancedSwitch }));
    await user.click(screen.getByRole("tab", { name: settingPageLabels.strength }));
    expect(screen.getByRole("textbox", { name: settingTexts.wall_loops!.label })).toHaveValue("4");
    expect(screen.getAllByText(t.sidebar.modified).length).toBeGreaterThan(0);
  });

  it("advanced mode explains each setting and resets a change", async () => {
    const user = userEvent.setup();
    renderPanel();
    await user.click(screen.getByRole("switch", { name: t.sidebar.advancedSwitch }));
    await user.click(screen.getByRole("tab", { name: settingPageLabels.strength }));
    await user.click(screen.getByRole("button", { name: t.sidebar.whatIs(settingTexts.wall_loops!.label) }));
    expect(screen.getByText(settingTexts.wall_loops!.what)).toBeInTheDocument();
    await user.keyboard("{Escape}");
    const walls = screen.getByRole("textbox", { name: settingTexts.wall_loops!.label });
    await user.clear(walls);
    await user.type(walls, "5{Enter}");
    await user.click(screen.getByRole("button", { name: `${t.sidebar.reset}: ${settingTexts.wall_loops!.label}` }));
    expect(screen.getByRole("textbox", { name: settingTexts.wall_loops!.label })).toHaveValue("2");
  });

  it("a drawing in the explanation picks the option", async () => {
    const user = userEvent.setup();
    renderPanel();
    await user.click(screen.getByRole("switch", { name: t.sidebar.advancedSwitch }));
    await user.click(screen.getByRole("button", { name: t.sidebar.whatIs(settingTexts.ironing_type!.label) }));
    const top = screen.getByRole("button", { name: settingTexts.ironing_type!.options!.top! });
    await user.click(top);
    expect(top).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByText(t.profiles.changed(1))).toBeInTheDocument();
  });

  it("offers a part's own settings only when there is a part", async () => {
    const user = userEvent.setup();
    renderPanel();
    await user.click(screen.getByRole("switch", { name: t.sidebar.advancedSwitch }));
    expect(screen.getByRole("tab", { name: t.sidebar.scopeGlobal })).toHaveAttribute("aria-selected", "true");
    expect(screen.getByRole("tab", { name: t.sidebar.scopeObjects })).toBeDisabled();
  });

  it("starts with automatic supports", () => {
    renderPanel();
    const all = screen.getByRole("radiogroup", { name: t.simple.support }).querySelectorAll("[role=radio]");
    expect(all[0]).toHaveTextContent(t.simple.supportOptions.auto!.label);
    expect(all[0]).toHaveAttribute("aria-checked", "true");
  });

  it("a support choice reads back as picked", async () => {
    const user = userEvent.setup();
    renderPanel();
    const none = screen.getByRole("radio", { name: new RegExp(t.simple.supportOptions.none!.label) });
    await user.click(none);
    expect(none).toHaveAttribute("aria-checked", "true");
  });
});
