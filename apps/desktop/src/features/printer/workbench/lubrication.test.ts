import { beforeEach, describe, expect, it } from "vitest";
import type { DeviceInfo } from "../cloudApi";
import {
  loadLubrication,
  lubricationGuide,
  lubricationKey,
  lubricationStatus,
  lubricationSteps,
  markLubricated,
  NEW_RECORD,
  parsePrintHours,
  saveLubrication,
  snoozeLubrication,
  tracksLubrication,
} from "./lubrication";

const DAY = 86_400_000;
const NOW = 1_800_000_000_000;
const KOBRA = "Anycubic Kobra 4";
const device = (totalPrintTime: string | null) => ({ totalPrintTime }) as DeviceInfo;

describe("parsePrintHours", () => {
  it.each([
    ["42hour15min", 42.25],
    ["120 hours 30 minutes", 120.5],
    ["2day3hour", 51],
    ["1,234h", 1234],
    ["45min", 0.75],
    ["36s", 0.01],
  ])("reads %s", (text, hours) => expect(parsePrintHours(text)).toBeCloseTo(hours));

  it.each([null, "", "  ", "4215", "--", "12 parsecs", "10hour?"])("does not guess from %s", (text) => expect(parsePrintHours(text)).toBeNull());
});

describe("lubricationStatus", () => {
  it("counts from new while no lubrication was recorded", () => {
    expect(lubricationStatus(KOBRA, device("299hour"), NEW_RECORD, NOW)).toMatchObject({ due: null, remainingHours: 1, notify: false });
    expect(lubricationStatus(KOBRA, device("300hour"), NEW_RECORD, NOW)).toMatchObject({ due: "hours", remainingHours: 0, notify: true });
  });

  it("starts over after one is recorded", () => {
    const done = markLubricated(NEW_RECORD, 320, NOW);
    expect(lubricationStatus(KOBRA, device("330hour"), done, NOW + DAY)).toMatchObject({ sinceHours: 10, due: null });
    expect(lubricationStatus(KOBRA, device("620hour"), done, NOW + DAY)).toMatchObject({ due: "hours", notify: true });
  });

  it("is due after three months even with few hours", () => {
    const done = markLubricated(NEW_RECORD, 320, NOW);
    expect(lubricationStatus(KOBRA, device("330hour"), done, NOW + 89 * DAY)?.due).toBeNull();
    expect(lubricationStatus(KOBRA, device("330hour"), done, NOW + 90 * DAY)).toMatchObject({ due: "months", notify: true });
  });

  it("stays quiet when put off, then asks again by hours or by days", () => {
    const later = snoozeLubrication(NEW_RECORD, 305, NOW);
    expect(lubricationStatus(KOBRA, device("310hour"), later, NOW + DAY)).toMatchObject({ due: "hours", notify: false });
    expect(lubricationStatus(KOBRA, device("325hour"), later, NOW + DAY)?.notify).toBe(true);
    expect(lubricationStatus(KOBRA, device("310hour"), later, NOW + 7 * DAY)?.notify).toBe(true);
  });

  it("counts from zero when the printer's counter was reset", () => {
    expect(lubricationStatus(KOBRA, device("12hour"), markLubricated(NEW_RECORD, 320, NOW), NOW)).toMatchObject({ sinceHours: 12, due: null });
  });

  it("says nothing without hours it can trust, or for printers that warn by themselves", () => {
    expect(lubricationStatus(KOBRA, device(null), NEW_RECORD, NOW)).toBeNull();
    expect(lubricationStatus("Bambu Lab A1", device("900hour"), NEW_RECORD, NOW)).toBeNull();
    expect(tracksLubrication("Anycubic Photon Mono M7")).toBe(false);
  });
});

describe("saved record", () => {
  beforeEach(() => localStorage.clear());

  it("keeps each printer apart and survives broken data", () => {
    const done = { ...markLubricated(NEW_RECORD, 50, NOW), everyHours: 500 };
    saveLubrication(1, done);
    expect(loadLubrication(1)).toEqual(done);
    expect(loadLubrication(2)).toEqual(NEW_RECORD);
    localStorage.setItem(lubricationKey(1), "{oops");
    expect(loadLubrication(1)).toEqual(NEW_RECORD);
    localStorage.setItem(lubricationKey(1), '{"everyHours":"x","doneAtHours":-4}');
    expect(loadLubrication(1)).toEqual(NEW_RECORD);
  });
});

it("links each Kobra to its own guide", () => {
  expect(lubricationGuide(KOBRA)).toContain("/kobra-4/");
  expect(lubricationGuide("Anycubic Kobra S1 Max")).toContain("/kobra-s1-max-combo/");
  expect(lubricationGuide("Anycubic Kobra S1")).toContain("/kobra-s1-combo/");
});

it("never sends one model's steps to another", () => {
  expect(lubricationSteps(KOBRA)).toBe("kobra4");
  expect(lubricationSteps("Anycubic Kobra X")).toBe("kobra4");
  expect(lubricationSteps("Anycubic Kobra S1 Combo")).toBe("kobraS1");
  expect(lubricationSteps("Anycubic Kobra S1 Max")).toBe("other");
  expect(lubricationSteps("Anycubic Kobra 3 V2")).toBe("other");
});
