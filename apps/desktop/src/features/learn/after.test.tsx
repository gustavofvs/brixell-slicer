import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { TooltipProvider } from "@/components/ui/tooltip";
import { t } from "@/i18n/pt-BR";
import { setHelp } from "@/lib/helpPrefs";
import { BrixellAccountProvider } from "../accounts/BrixellAccount";
import type { Origin } from "../community/api";
import { setCounting } from "../community/counting";
import { SlicerProvider } from "../slicer/SlicerContext";
import { testSetup } from "../slicer/ui/fixtures";
import { HowItWent } from "./HowItWent";
import { allPrints, forgetAll, noteSliced, notePrint } from "./prints";

const calls = vi.fn();
let answers: Record<string, (args: Record<string, unknown>) => unknown> = {};
vi.mock("@tauri-apps/api/core", () => ({
  isTauri: () => true,
  invoke: async (cmd: string, args: Record<string, unknown> = {}) => {
    calls(cmd, args);
    return answers[cmd]?.(args);
  },
}));
vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn(async () => () => {}) }));
vi.mock("../welcome/lesson", () => ({ useLessonPhase: () => "closed" }));

const HOUR = 3_600_000;
const mine: Origin = {
  changes: { printer: "Test printer", process: { base: "0.20mm Standard", values: { wall_loops: 4 } }, filament: null },
  shared: null,
  exact: false,
};
const theirs: Origin = { ...mine, shared: "s1", exact: true };
const signedIn = { available: true, signedIn: true, username: "bia", role: "user" };

/** Slices with the person's own settings and saves the file, long enough ago to be over. */
const print = async (origin: Origin, gcode = "/a.gcode", { hoursAgo = 10, tuned = true } = {}) => {
  answers.community_origin = () => origin;
  noteSliced(
    gcode,
    { name: "vaso", machine: "Test printer", materials: ["PLA"], printSeconds: 1800 },
    { machine: "Test printer", process: "PLA forte", overrides: {}, filament: "PLA Basic" },
    tuned,
  );
  notePrint(gcode, null, null, Date.now() - hoursAgo * HOUR);
  await new Promise((r) => setTimeout(r));
};
const show = () =>
  render(
    <TooltipProvider>
      <BrixellAccountProvider>
        <SlicerProvider setup={testSetup}>
          <HowItWent />
        </SlicerProvider>
      </BrixellAccountProvider>
    </TooltipProvider>,
  );
const button = (name: string) => screen.findByRole("button", { name });
const counted = () => calls.mock.calls.filter(([c]) => c === "community_count_print").map(([, a]) => a as unknown);

beforeEach(() => {
  calls.mockReset();
  localStorage.clear();
  forgetAll();
  answers = { account_status: () => signedIn, get_printer_setup: () => testSetup, list_printers: () => [testSetup.machine], community_count_print: () => true };
});

describe("after a print with settings from the community", () => {
  it("counts nothing before the person agrees, then counts this one and the next without asking", async () => {
    const user = userEvent.setup();
    await print(theirs);
    show();
    await user.click(await button(t.learn.good));
    expect(await screen.findByText(new RegExp("PLA forte"))).toBeInTheDocument();
    expect(counted()).toEqual([]);
    await user.click(await button(t.learn.after.count));
    const [first] = allPrints();
    await waitFor(() => expect(counted()).toEqual([{ setting: "s1", print: first!.id, good: true }]));
    await waitFor(() => expect(localStorage.getItem("brixell.community.uses")).toBe("[]"));

    await print(theirs, "/b.gcode");
    await user.click(await button(t.learn.good));
    await waitFor(() => expect(counted()).toHaveLength(2));
    await waitFor(() => expect(screen.queryByRole("button", { name: t.learn.after.count })).not.toBeInTheDocument());
  });

  it("a no is final: it sends nothing and does not ask about these prints again", async () => {
    const user = userEvent.setup();
    await print(theirs);
    show();
    await user.click(await button(t.learn.good));
    await user.click(await button(t.learn.after.dontCount));
    await print(theirs, "/b.gcode");
    expect(allPrints()).toHaveLength(1);
    expect(counted()).toEqual([]);
  });

  it("keeps the print for later when there is no connection", async () => {
    const user = userEvent.setup();
    setCounting(true);
    answers.community_count_print = () => {
      throw { code: "accountNetwork", detail: "" };
    };
    await print(theirs);
    const { unmount } = show();
    await user.click(await button(t.learn.good));
    await waitFor(() => expect(counted()).toHaveLength(1));
    unmount();
    answers.community_count_print = () => true;
    show();
    await waitFor(() => expect(counted()).toHaveLength(2));
    await waitFor(() => expect(localStorage.getItem("brixell.community.uses")).toBe("[]"));
  });

  it("does not count, or ask, when the settings were changed after installing", async () => {
    await print({ ...theirs, exact: false });
    expect(allPrints()).toEqual([]);
  });
});

describe("after a good print with the person's own settings", () => {
  it("offers to publish them, already filled in", async () => {
    const user = userEvent.setup();
    answers.community_publish = () => "n1";
    await print(mine);
    show();
    await user.click(await button(t.learn.good));
    await user.click(await button(t.learn.after.publish));
    // The settings of the print, not what is on the plate now.
    expect(calls).not.toHaveBeenCalledWith("community_changes", expect.anything());
    await user.click(await button(t.community.send));
    await waitFor(() =>
      expect(calls).toHaveBeenCalledWith("community_publish", {
        changes: mine.changes,
        name: "PLA 0,20 mm",
        description: expect.stringContaining("30 min") as string,
        replace: false,
      }),
    );
    await waitFor(() => expect(screen.queryByRole("region", { name: t.learn.region })).not.toBeInTheDocument());
  });

  it("closing the window with Esc is not closing the card under it", async () => {
    const user = userEvent.setup();
    await print(mine);
    show();
    await user.click(await button(t.learn.good));
    await user.click(await button(t.learn.after.publish));
    await user.click(screen.getByRole("combobox"));
    await user.keyboard("{Escape}");
    expect(screen.getByRole("dialog")).toBeInTheDocument();
  });

  it("offers nothing after a bad print, soon after another offer, or when turned off", async () => {
    const user = userEvent.setup();
    await print(mine);
    show();
    await user.click(await button(t.learn.bad));
    await user.click(await button(t.learn.problems.loose));
    await user.click(await button(t.learn.save));
    expect(screen.queryByRole("button", { name: t.learn.after.publish })).not.toBeInTheDocument();

    await print(mine, "/b.gcode");
    await user.click(await button(t.learn.good));
    await user.click((await screen.findAllByRole("button", { name: t.learn.later }))[0]!);
    const other: Origin = { ...mine, changes: { ...mine.changes, process: { base: "0.20mm Standard", values: { wall_loops: 5 } } } };
    await print(other, "/c.gcode");
    expect(allPrints()).toHaveLength(2);

    forgetAll();
    setHelp("share", false);
    await print(other, "/d.gcode");
    expect(allPrints()).toEqual([]);
  });

  it("offers nothing for the ready choices of the simple mode, which everyone has", async () => {
    await print(mine, "/a.gcode", { tuned: false });
    expect(allPrints()).toEqual([]);
  });

  it("offers nothing for a profile used as it came", async () => {
    await print({ ...mine, changes: { ...mine.changes, process: { base: "0.20mm Standard", values: {} } } });
    expect(allPrints()).toEqual([]);
  });
});
