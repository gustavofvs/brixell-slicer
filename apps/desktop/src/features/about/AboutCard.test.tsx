import { render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const invoke = vi.fn();
vi.mock("@tauri-apps/api/core", () => ({ isTauri: () => true, invoke }));

const { AboutCard } = await import("./AboutCard");
const { t } = await import("../../i18n/pt-BR");

describe("AboutCard", () => {
  beforeEach(() => {
    invoke.mockReset();
  });

  it("shows version, system and architecture from Rust", async () => {
    invoke.mockResolvedValue({ name: "x", version: "1.2.3", os: "macos", arch: "aarch64" });
    render(<AboutCard />);
    expect(screen.getByText(t.about.loading)).toBeInTheDocument();
    expect(await screen.findByText("1.2.3")).toBeInTheDocument();
    expect(screen.getByText("macOS")).toBeInTheDocument();
    expect(screen.getByText("aarch64")).toBeInTheDocument();
    expect(invoke).toHaveBeenCalledWith("get_app_info");
  });

  it("shows an error when the command fails", async () => {
    invoke.mockRejectedValue(new Error("boom"));
    render(<AboutCard />);
    expect(await screen.findByRole("alert")).toHaveTextContent(t.about.loadError);
  });
});
