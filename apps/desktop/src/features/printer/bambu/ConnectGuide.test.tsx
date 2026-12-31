import { act, render, renderHook, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { t } from "@/i18n";
import { BAMBU_CONNECT, ConnectGuide, hasBambuConnect } from "./ConnectGuide";

const actions = { openInBambuConnect: vi.fn(async () => undefined as void), saveGcode: vi.fn(async () => true) };
const setConnectGuide = vi.fn();
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock("../bambuApi", () => ({ useBambuPrinters: () => [] }));
vi.mock("../../slicer/SlicerContext", () => ({
  useSlicer: () => ({ state: { setup: { machine: { name: "A1", model: "Bambu Lab A1", cloud: false, gcode3mf: true } }, slice: { status: "idle" } }, actions }),
}));
vi.mock("../../slicer/ui/ShellContext", () => ({ useShell: () => ({ setPrinting: vi.fn(), setConnectGuide }) }));
const { usePrintOut } = await import("../../slicer/ui/usePrintOut");

describe("Bambu Connect", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
  });

  it("says where to download it and what to press there", async () => {
    const user = userEvent.setup();
    const [onOpen, onSave, onClose] = [vi.fn(), vi.fn(), vi.fn()];
    render(<ConnectGuide onOpen={onOpen} onSave={onSave} onClose={onClose} />);
    expect(screen.getByRole("link", { name: t.bambu.connect.download })).toHaveAttribute("href", BAMBU_CONNECT);
    expect(screen.getAllByRole("listitem")).toHaveLength(t.bambu.connect.once.length + t.bambu.connect.each.length);
    await user.click(screen.getByRole("button", { name: t.bambu.connect.save }));
    await user.click(screen.getByRole("button", { name: t.bambu.connect.open }));
    await user.click(screen.getByRole("button", { name: t.bambu.connect.later }));
    for (const heard of [onSave, onOpen, onClose]) expect(heard).toHaveBeenCalledTimes(1);
  });

  it("explains once, then hands the plate over straight away", async () => {
    const { result } = renderHook(() => usePrintOut());
    act(() => result.current.print("manual"));
    expect(setConnectGuide).toHaveBeenLastCalledWith(true);
    expect(actions.openInBambuConnect).not.toHaveBeenCalled();

    await act(async () => result.current.handToConnect());
    expect(setConnectGuide).toHaveBeenLastCalledWith(false);
    await act(async () => result.current.print("manual"));
    expect(actions.openInBambuConnect).toHaveBeenCalledTimes(2);
  });

  it("goes back to the steps when the system finds no such program", async () => {
    actions.openInBambuConnect.mockRejectedValueOnce({ code: "bambuConnectMissing", detail: "" });
    const { result } = renderHook(() => usePrintOut());
    await act(async () => result.current.handToConnect());
    expect(setConnectGuide).toHaveBeenLastCalledWith(true);
    expect(hasBambuConnect()).toBe(false);
  });
});
