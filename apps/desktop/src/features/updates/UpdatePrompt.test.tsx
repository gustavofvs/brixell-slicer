import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

const check = vi.fn();
const relaunch = vi.fn();
vi.mock("@tauri-apps/api/core", () => ({ isTauri: () => true, invoke: vi.fn() }));
vi.mock("@tauri-apps/plugin-updater", () => ({ check }));
vi.mock("@tauri-apps/plugin-process", () => ({ relaunch }));

const { UpdatePrompt } = await import("./UpdatePrompt");
const { launchDecision, scheduledVersion } = await import("./launchUpdate");
const { t } = await import("../../i18n");
const T = t.updates.prompt;

const found = (downloadAndInstall = vi.fn(async () => {})) => ({ version: "0.3.0", currentVersion: "0.2.0", body: "Intro.\n\n- **Menu na peça.** Clique nela.\n\n<!-- more -->\n\n## Fixes\n- Longo.", downloadAndInstall });

describe("launchDecision", () => {
  it("asks for a new version, installs one the user scheduled", () => {
    expect(launchDecision(null, "0.3.0")).toBe("none");
    expect(launchDecision("0.3.0", null)).toBe("ask");
    expect(launchDecision("0.3.0", "0.3.0")).toBe("install");
    expect(launchDecision("0.4.0", "0.3.0")).toBe("ask");
  });
});

describe("UpdatePrompt", () => {
  beforeEach(() => {
    localStorage.clear();
    check.mockReset();
    relaunch.mockReset();
  });

  it("offers now, next launch and later, with the release notes", async () => {
    check.mockResolvedValue(found());
    render(<UpdatePrompt enabled />);
    expect(await screen.findByText(T.body("0.3.0", "0.2.0"))).toBeInTheDocument();
    expect(screen.getByRole("dialog", { name: T.kinds.version.title })).toBeInTheDocument();
    expect(screen.getByText("Menu na peça")).toBeInTheDocument();
    expect(screen.queryByText(/Longo/)).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: T.nextLaunch }));
    expect(scheduledVersion()).toBe("0.3.0");
    expect(screen.queryByText(T.body("0.3.0", "0.2.0"))).not.toBeInTheDocument();
  });

  it("installs now and restarts", async () => {
    const downloadAndInstall = vi.fn(async () => {});
    check.mockResolvedValue(found(downloadAndInstall));
    render(<UpdatePrompt enabled />);
    await userEvent.click(await screen.findByRole("button", { name: T.now }));
    expect(downloadAndInstall).toHaveBeenCalled();
    await vi.waitFor(() => expect(relaunch).toHaveBeenCalled());
  });

  it("installs a version scheduled last time without asking", async () => {
    localStorage.setItem("brixell.update.nextLaunch", "0.3.0");
    const downloadAndInstall = vi.fn(async () => {});
    check.mockResolvedValue(found(downloadAndInstall));
    render(<UpdatePrompt enabled />);
    await vi.waitFor(() => expect(relaunch).toHaveBeenCalled());
    expect(screen.queryByRole("button", { name: T.now })).not.toBeInTheDocument();
    expect(scheduledVersion()).toBeNull();
  });
});
