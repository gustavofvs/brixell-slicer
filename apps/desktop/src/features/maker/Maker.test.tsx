import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { TooltipProvider } from "@/components/ui/tooltip";
import { t } from "@/i18n";
import { SlicerProvider } from "../slicer/SlicerContext";
import { testSetup } from "../slicer/ui/fixtures";
import Maker from "./Maker";

const api = vi.hoisted(() => ({ previewPiece: vi.fn(), makePieces: vi.fn() }));
vi.mock("../slicer/api", async (original) => {
  const real = await original<typeof import("../slicer/api")>();
  return { ...real, api: { ...real.api, ...api } };
});
// WebGL isn't there in tests.
vi.mock("./PieceView", () => ({ PieceView: ({ label }: { label: string }) => <div role="img" aria-label={label} /> }));

const m = t.maker;
const show = () =>
  render(
    <TooltipProvider>
      <SlicerProvider setup={testSetup}>
        <Dialog open>
          <DialogContent>
            <Maker />
          </DialogContent>
        </Dialog>
      </SlicerProvider>
    </TooltipProvider>,
  );

describe("make it now", () => {
  beforeEach(() => {
    localStorage.clear();
    vi.clearAllMocks();
    api.previewPiece.mockResolvedValue({ parts: [], size: [70, 24, 3.6], thin: false, missing: [] });
    api.makePieces.mockResolvedValue({ models: [], details: [], feet: [] });
  });

  it("shows the piece of the name, and only makes it once there is one", async () => {
    show();
    expect(screen.getByRole("button", { name: m.print })).toBeDisabled();
    await userEvent.type(screen.getByLabelText(m.name), "Zoë");
    await userEvent.click(screen.getByRole("radio", { name: m.kinds.medal }));
    expect(screen.getByRole("img", { name: m.preview(m.kinds.medal, "Zoë") })).toBeTruthy();
    await waitFor(() => expect(api.previewPiece).toHaveBeenLastCalledWith(expect.objectContaining({ kind: "medal", text: "Zoë" })));
    await userEvent.click(screen.getByRole("button", { name: m.print }));
    expect(api.makePieces).toHaveBeenCalledWith([expect.objectContaining({ kind: "medal", text: "Zoë" })], m.foot);
  });

  it("makes one piece per line, all with the same second line", async () => {
    show();
    await userEvent.click(screen.getByRole("switch", { name: m.several }));
    await userEvent.type(screen.getByLabelText(m.names), "Ana{enter}{enter}João");
    await userEvent.type(screen.getByLabelText(m.secondForAll), "2027");
    expect(screen.getByText(m.showing(2, 2))).toBeTruthy();
    await userEvent.click(screen.getByRole("button", { name: m.printMany(2) }));
    const pieces = api.makePieces.mock.calls[0]![0] as { text: string; second: string }[];
    expect(pieces.map((p) => [p.text, p.second])).toEqual([
      ["Ana", "2027"],
      ["João", "2027"],
    ]);
  });

  it("offers a bigger size when the letters would be too thin", async () => {
    api.previewPiece.mockResolvedValue({ parts: [], size: [70, 24, 3.6], thin: true, missing: ["😀"] });
    show();
    expect(await screen.findByText(m.missing("😀"))).toBeTruthy();
    await userEvent.click(await screen.findByRole("button", { name: m.bigger }));
    await waitFor(() => expect(api.previewPiece).toHaveBeenLastCalledWith(expect.objectContaining({ size: 73 })));
  });
});
