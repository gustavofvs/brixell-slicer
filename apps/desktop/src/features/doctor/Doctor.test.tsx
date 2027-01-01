import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, expect, it, vi } from "vitest";
import { ConfirmHost } from "@/components/ui/confirm";
import { TooltipProvider } from "@/components/ui/tooltip";
import { t } from "@/i18n";
import { SlicerProvider, useSlicer } from "../slicer/SlicerContext";
import { testSetup } from "../slicer/ui/fixtures";
import { openDoctor } from "./doctorModel";
import { DoctorHost } from "./DoctorHost";

const answers = vi.hoisted(() => ({ calls: [] as string[], photo: (): unknown => null, reader: "ready" }));
vi.mock("@tauri-apps/api/core", () => ({
  isTauri: () => true,
  invoke: async (cmd: string) => {
    answers.calls.push(cmd);
    if (cmd === "read_print_photo") return answers.photo();
    return { get_printer_setup: testSetup, list_printers: [testSetup.machine], photo_reader: answers.reader }[cmd];
  },
}));
vi.mock("../learn/photos", () => ({ shrinkPhoto: async (f: Blob) => f, loadPhoto: async () => null }));
vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn(async () => () => {}) }));

const Probe = () => <output data-testid="walls">{String(useSlicer().state.overrides.wall_loops)}</output>;
const walls = () => screen.getByTestId("walls").textContent;

beforeEach(() => {
  localStorage.clear();
  answers.calls = [];
  answers.reader = "ready";
  URL.createObjectURL = () => "blob:photo";
  URL.revokeObjectURL = () => undefined;
});

const withPhoto = async () => {
  const user = userEvent.setup();
  render(
    <SlicerProvider setup={testSetup}>
      <DoctorHost />
      <ConfirmHost />
    </SlicerProvider>,
  );
  act(() => openDoctor());
  await screen.findByRole("button", { name: t.doctor.defects.weak.name });
  const photo = new File(["jpeg"], "part.jpg", { type: "image/jpeg" });
  // jsdom has no bytes in a File.
  photo.arrayBuffer = async () => new ArrayBuffer(4);
  await user.upload(document.querySelector<HTMLInputElement>('input[type="file"]')!, photo);
  return user;
};

it("changes one thing, takes it back, and offers the next one on the next visit", async () => {
  const user = userEvent.setup();
  const d = t.doctor;
  render(
    <TooltipProvider>
      <SlicerProvider setup={testSetup}>
        <Probe />
        <DoctorHost />
      </SlicerProvider>
    </TooltipProvider>,
  );
  act(() => openDoctor());
  await user.click(await screen.findByRole("button", { name: d.defects.weak.name }));
  expect(screen.getByRole("heading", { name: d.steps.moreWalls.title })).toBeInTheDocument();

  await user.click(screen.getByRole("button", { name: d.apply }));
  expect(walls()).toBe("3");
  expect(screen.getByRole("status")).toHaveTextContent(d.changed);
  // Two changes at once would not tell which one worked.
  expect(screen.queryByText(d.otherwise)).toBeNull();

  await user.click(screen.getByRole("button", { name: t.toolbar.undo }));
  expect(walls()).toBe("undefined");

  await user.click(screen.getByRole("button", { name: d.apply }));
  await user.click(screen.getByRole("button", { name: t.learn.back }));
  await user.click(screen.getByRole("button", { name: d.defects.weak.name }));
  expect(screen.getByRole("heading", { name: d.steps.layDown.title })).toBeInTheDocument();
  await user.click(screen.getByRole("button", { name: d.did }));
  expect(screen.getByRole("status")).toHaveTextContent(d.noted);
  expect(screen.queryByRole("button", { name: t.toolbar.undo })).toBeNull();
});

it("opens at the defect the person told about, and says when it is the printer", async () => {
  render(
    <SlicerProvider setup={testSetup}>
      <DoctorHost />
    </SlicerProvider>,
  );
  act(() => openDoctor({ defect: "shifted" }));
  expect(await screen.findByText(t.doctor.machineFault)).toBeInTheDocument();
});

it("sends the photo only after a yes, and leaves the choice to the person", async () => {
  const r = t.doctor.reader;
  const user = await withPhoto();
  answers.photo = () => ({ defect: "strings", also: ["weak", "made up"], unsure: false, saw: "Thin hairs between the towers." });

  await user.click(await screen.findByRole("button", { name: r.ask }));
  await user.click(await screen.findByRole("button", { name: r.notNow }));
  expect(answers.calls).not.toContain("read_print_photo");

  await user.click(screen.getByRole("button", { name: r.ask }));
  await user.click(await screen.findByRole("button", { name: r.send }));
  expect(await screen.findByText(r.guess(t.doctor.defects.strings.name))).toBeInTheDocument();
  expect(screen.getByText("Thin hairs between the towers.")).toBeInTheDocument();
  expect(screen.getByRole("button", { name: `${t.doctor.defects.strings.name} ${r.mark}` })).toBeInTheDocument();
  // It points, it does not choose.
  await user.click(screen.getByRole("button", { name: `${t.doctor.defects.weak.name} ${r.also}` }));
  expect(screen.getByRole("heading", { name: t.doctor.defects.weak.name })).toBeInTheDocument();
});

it("says why the photo was not read, and a stopped reading leaves no answer behind", async () => {
  const r = t.doctor.reader;
  localStorage.setItem("brixell.doctor.sendPhoto", "1");
  const user = await withPhoto();
  answers.photo = () => Promise.reject({ code: "aiLimit", detail: "" });
  await user.click(await screen.findByRole("button", { name: r.ask }));
  expect(await screen.findByRole("alert")).toHaveTextContent(r.limit);

  let answer: (reading: unknown) => void = () => {};
  answers.photo = () => new Promise((resolve) => (answer = resolve));
  await user.click(screen.getByRole("button", { name: r.ask }));
  await user.click(await screen.findByRole("button", { name: r.stop }));
  expect(answers.calls).toContain("stop_reading_photo");
  await act(async () => answer({ defect: "top", also: [], unsure: false, saw: "" }));
  expect(screen.queryByText(r.guess(t.doctor.defects.top.name))).toBeNull();
  expect(screen.getByRole("button", { name: r.ask })).toBeInTheDocument();
});

it("explains what is missing when there is no program to read photos", async () => {
  answers.reader = "signedOut";
  await withPhoto();
  expect(await screen.findByText(t.doctor.reader.signedOut)).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: t.doctor.reader.ask })).toBeNull();
});
