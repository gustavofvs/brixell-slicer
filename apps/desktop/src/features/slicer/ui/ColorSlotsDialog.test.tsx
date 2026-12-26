import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { useEffect } from "react";
import { beforeEach, expect, it, vi } from "vitest";
import { TooltipProvider } from "@/components/ui/tooltip";
import { t } from "@/i18n";
import { printerApi } from "../../printer/printerApi";
import { askColorSlots } from "../colorSlots";
import { SlicerProvider, useSlicer } from "../SlicerContext";
import type { SlicerState } from "../state";
import type { PrinterSetup } from "../types";
import { ColorSlotsDialog } from "./ColorSlotsDialog";

const PLA = { name: "Anycubic PLA @K4", material: "PLA", user: false };
const PETG = { name: "Anycubic PETG @K4", material: "PETG", user: false };
const setup = {
  machine: { name: "Kobra 4", bedSize: [250, 250], maxHeight: 250, multiMaterial: true, cloud: true },
  processes: [{ name: "0.20", layerHeight: 0.2, values: {}, user: false }],
  defaultProcess: "0.20",
  filaments: [PLA, PETG],
  defaultFilament: PLA.name,
  settings: [],
  strengths: [],
} as unknown as PrinterSetup;

const colors = [
  { filament: PLA.name, color: "#0e8a3c", name: "Green" },
  { filament: PETG.name, color: "#f1f0ec", name: "White" },
];

const seen = vi.fn<(state: SlicerState) => void>();
function Probe() {
  const { state } = useSlicer();
  useEffect(() => seen(state), [state]);
  return null;
}

beforeEach(() => {
  localStorage.clear();
  vi.restoreAllMocks();
});

async function open() {
  render(
    <SlicerProvider setup={setup}>
      <TooltipProvider>
        <Probe />
        <ColorSlotsDialog />
      </TooltipProvider>
    </SlicerProvider>,
  );
  await act(async () => askColorSlots(colors));
}

const places = (name: string) => within(screen.getByRole("radiogroup", { name: t.colorSlots.placeOf(name) })).getAllByRole("radio");

it("asks by number when the printer can't be read, and sets the plate", async () => {
  vi.spyOn(printerApi, "status").mockResolvedValue({ signedIn: false, user: null } as never);
  await open();
  expect(screen.getByText(t.colorSlots.notRead)).toBeTruthy();
  expect(places("Green")[0]!.getAttribute("aria-checked")).toBe("true");
  fireEvent.click(places("Green")[1]!);
  // The other color takes the place that was left.
  expect(places("White")[0]!.getAttribute("aria-checked")).toBe("true");
  fireEvent.click(screen.getByRole("button", { name: t.colorSlots.confirm }));
  expect(seen.mock.lastCall![0].slots.slice(0, 2)).toEqual([
    { filament: PETG.name, color: "#f1f0ec" },
    { filament: PLA.name, color: "#0e8a3c" },
  ]);
  expect(screen.queryByText(t.colorSlots.title)).toBeNull();
});

it("fills in the spools the printer has", async () => {
  const printer = { id: "1", name: "K4", model: "Kobra 4", online: true };
  const slot = (index: number, material: string, color: number[]) => ({ index, material, color, loaded: true, rfid: false });
  vi.spyOn(printerApi, "status").mockResolvedValue({ signedIn: true, user: "g" } as never);
  vi.spyOn(printerApi, "printers").mockResolvedValue([printer] as never);
  vi.spyOn(printerApi, "printerDetail").mockResolvedValue({
    printer,
    ace: [{ id: 0, slots: [slot(0, "PETG", [0, 0, 0]), slot(1, "PETG", [255, 0, 0]), slot(2, "PETG", [240, 240, 240]), slot(3, "PLA", [20, 140, 60])] }],
  } as never);
  await open();
  await act(async () => {});
  expect(places("Green")[3]!.getAttribute("aria-checked")).toBe("true");
  expect(places("White")[2]!.getAttribute("aria-checked")).toBe("true");
  fireEvent.click(places("Green")[0]!);
  expect(screen.getByText(t.colorSlots.otherMaterial("Green", "PLA", "PETG"))).toBeTruthy();
});
