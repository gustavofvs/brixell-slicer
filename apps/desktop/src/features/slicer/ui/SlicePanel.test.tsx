import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

vi.mock("@tauri-apps/api/core", () => ({ isTauri: () => false, invoke: vi.fn() }));

const { SlicerProvider } = await import("../SlicerContext");
const { SlicePanel } = await import("./SlicePanel");
const { testSetup } = await import("./fixtures");
const { t } = await import("../../../i18n/pt-BR");

describe("SlicePanel", () => {
  it("needs a part on the plate before slicing", () => {
    render(
      <SlicerProvider setup={testSetup}>
        <SlicePanel />
      </SlicerProvider>,
    );
    expect(screen.getByRole("button", { name: t.slice.button })).toBeDisabled();
    expect(screen.getByText(t.slice.empty)).toBeInTheDocument();
  });
});
