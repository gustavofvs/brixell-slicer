import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

const check = vi.fn();
const relaunch = vi.fn();
vi.mock("@tauri-apps/api/core", () => ({ isTauri: () => true, invoke: vi.fn() }));
vi.mock("@tauri-apps/plugin-updater", () => ({ check }));
vi.mock("@tauri-apps/plugin-process", () => ({ relaunch }));

const { UpdatesCard } = await import("./UpdatesCard");
const { t } = await import("../../i18n/pt-BR");

describe("UpdatesCard", () => {
  beforeEach(() => {
    check.mockReset();
    relaunch.mockReset();
    vi.spyOn(console, "error").mockImplementation(() => {});
  });

  it("reports when the app is up to date", async () => {
    check.mockResolvedValue(null);
    render(<UpdatesCard />);
    await userEvent.click(screen.getByRole("button", { name: t.updates.check }));
    expect(await screen.findByText(t.updates.upToDate)).toBeInTheDocument();
  });

  it("downloads, installs and offers a restart", async () => {
    const downloadAndInstall = vi.fn(async (onEvent: (e: unknown) => void) => {
      onEvent({ event: "Started", data: { contentLength: 200 } });
      onEvent({ event: "Progress", data: { chunkLength: 100 } });
      onEvent({ event: "Progress", data: { chunkLength: 100 } });
      onEvent({ event: "Finished" });
    });
    check.mockResolvedValue({ version: "0.2.0", downloadAndInstall });
    render(<UpdatesCard />);

    await userEvent.click(screen.getByRole("button", { name: t.updates.check }));
    expect(await screen.findByText(t.updates.available("0.2.0"))).toBeInTheDocument();

    await userEvent.click(screen.getByRole("button", { name: t.updates.install }));
    expect(await screen.findByText(t.updates.ready)).toBeInTheDocument();

    await userEvent.click(screen.getByRole("button", { name: t.updates.restart }));
    expect(relaunch).toHaveBeenCalledOnce();
  });

  it("shows a retry button when the check fails", async () => {
    check.mockRejectedValue(new Error("offline"));
    render(<UpdatesCard />);
    await userEvent.click(screen.getByRole("button", { name: t.updates.check }));
    expect(await screen.findByRole("alert")).toHaveTextContent(t.updates.error);
    expect(screen.getByRole("button", { name: t.updates.retry })).toBeEnabled();
  });
});
