import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { t } from "@/i18n/pt-BR";
import { setHelp } from "@/lib/helpPrefs";

const savePhoto = vi.fn(async () => undefined);
const photoFile = new Blob(["x"], { type: "image/jpeg" });
vi.mock("./photos", () => ({ savePhoto, shrinkPhoto: async () => photoFile, loadPhoto: async () => null, deletePhoto: async () => undefined }));
const plain = vi.fn();
const success = vi.fn();
vi.mock("sonner", () => ({ toast: Object.assign(plain, { success, error: vi.fn() }) }));
const job = vi.fn();
vi.mock("../printer/cloudApi", () => ({ cloudApi: { job } }));
vi.mock("@/lib/tauri", () => ({ inDesktopApp: () => true }));

const { allPrints, forgetAll, noteChoice, noteJob, notePrint } = await import("./prints");
const { HowItWent } = await import("./HowItWent");
const { LearnedSection } = await import("./LearnedSection");

// Nothing is asked over the welcome lesson.
vi.mock("../welcome/lesson", () => ({ useLessonPhase: () => "closed" }));

const click = (name: string) => userEvent.click(screen.getByRole("button", { name }));
const card = () => screen.queryByRole("region", { name: t.learn.region });
const send = (printer: number | null = 7) => {
  noteChoice("/a.gcode", {
    name: "vaso",
    machine: "Kobra 4",
    materials: ["PLA"],
    purpose: "use",
    taste: "balanced",
    lowAdhesion: false,
    learned: {},
    printSeconds: 60,
  });
  notePrint("/a.gcode", printer);
};
const finished = { projectId: 3, name: "vaso", state: "finished" };

describe("asking how a print came out", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
    forgetAll();
    job.mockResolvedValue(finished);
    URL.createObjectURL = () => "blob:x";
    URL.revokeObjectURL = () => undefined;
  });

  it("asks when the printer finishes, without taking the keyboard, and thanks for a good one", async () => {
    send();
    render(<HowItWent />);
    await waitFor(() => expect(card()).toBeTruthy());
    expect(job).toHaveBeenCalledWith(7);
    expect(document.activeElement).toBe(document.body);
    await click(t.learn.good);
    expect(allPrints()[0]!.answer).toMatchObject({ ok: true });
    expect(success).toHaveBeenCalledWith(t.learn.goodNoted);
    await waitFor(() => expect(card()).toBeNull());
  });

  it("keeps what went wrong and the photo, and says what changes and what does not", async () => {
    send();
    render(<HowItWent />);
    await waitFor(() => expect(card()).toBeTruthy());
    await userEvent.upload(screen.getByLabelText(t.learn.photo, { selector: "input" }), new File(["x"], "vaso.png", { type: "image/png" }));
    expect(await screen.findByAltText(t.learn.photoOf("vaso"))).toBeTruthy();
    await click(t.learn.bad);
    expect(screen.getByRole("button", { name: t.learn.save })).toBeDisabled();
    await click(t.learn.problems.loose);
    await click(t.learn.problems.strings);
    await click(t.learn.save);
    expect(allPrints()[0]!.answer).toMatchObject({ ok: false, problems: ["loose", "strings"] });
    expect(savePhoto).toHaveBeenCalledWith(allPrints()[0]!.id, photoFile);
    await waitFor(() => expect(allPrints()[0]!.photo).toBe(true));
    expect(plain).toHaveBeenCalledWith(t.learn.noted, expect.objectContaining({ description: `${t.learn.next.loose} ${t.learn.next.strings}` }));
  });

  it("turned off, neither asks nor watches the printer", () => {
    send();
    setHelp("learn", false);
    render(<HowItWent />);
    act(() => noteJob(7, finished));
    expect(card()).toBeNull();
    expect(job).not.toHaveBeenCalled();
  });

  it("shows what was learned in the settings and forgets it when asked", async () => {
    send();
    noteJob(7, finished);
    render(<LearnedSection />);
    await click(t.learn.answerNow);
    await click(t.learn.bad);
    await click(t.learn.problems.stuck);
    await click(t.learn.save);
    const what = t.learn.lessons.gap(1);
    expect(screen.getByText(what)).toBeTruthy();
    expect(screen.getByText("PLA · Kobra 4")).toBeTruthy();
    await click(t.learn.forgetLesson(what));
    expect(screen.queryByText(what)).toBeNull();
    const row = screen.getByRole("listitem");
    await userEvent.click(within(row).getByRole("button", { name: t.learn.forgetPrint("vaso") }));
    expect(allPrints()).toEqual([]);
  });
});
