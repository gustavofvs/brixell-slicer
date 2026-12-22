import { describe, expect, it } from "vitest";
import { BrixMotion, idleGesture, type BrixGesture } from "./brixMotion";

function run(motion: BrixMotion, seconds: number): boolean {
  let moving = true;
  for (let i = 0; i < seconds * 60; i++) moving = motion.step(1 / 60);
  return moving;
}

describe("BrixMotion", () => {
  it("stops asking for frames once it is still", () => {
    const brix = new BrixMotion();
    brix.play("wave");
    expect(run(brix, 0.5)).toBe(true);
    expect(run(brix, 4)).toBe(false);
  });

  it("keeps moving while busy", () => {
    const brix = new BrixMotion();
    brix.setMood("busy");
    expect(run(brix, 10)).toBe(true);
    expect(brix.eyes).toBe("Open");
  });

  it("changes the eyes with the mood and opens the lids again", () => {
    const brix = new BrixMotion();
    brix.setMood("error");
    run(brix, 3);
    expect(brix.eyes).toBe("Cross");
    expect(brix.pose.lid).toBeGreaterThan(0.95);
  });

  it("blinks and goes back to rest", () => {
    const brix = new BrixMotion();
    brix.blink();
    let lowest = 1;
    for (let i = 0; i < 60; i++) {
      brix.step(1 / 60);
      lowest = Math.min(lowest, brix.pose.lid);
    }
    expect(lowest).toBeLessThan(0.2);
    expect(run(brix, 3)).toBe(false);
    expect(brix.pose.lid).toBeCloseTo(1, 1);
  });

  it("turns towards the pointer and back", () => {
    const brix = new BrixMotion();
    const rest = brix.pose.yaw;
    brix.setLook({ x: 1, y: 0 });
    run(brix, 3);
    expect(brix.pose.yaw).toBeGreaterThan(0.5);
    brix.setLook(null);
    run(brix, 3);
    expect(brix.pose.yaw).toBeCloseTo(rest, 1);
  });

  it.each(["cheer", "dizzy"] as const)("faces the front again after %s", (end) => {
    const brix = new BrixMotion();
    const rest = brix.pose.yaw;
    if (end === "cheer") brix.play("cheer");
    else {
      brix.hold(14);
      run(brix, 1);
      brix.hold(null);
      expect(Math.abs(brix.pose.yaw - rest)).toBeLessThan(Math.PI + 0.5);
    }
    run(brix, 5);
    expect(brix.pose.yaw).toBeCloseTo(rest, 1);
  });

  it.each<BrixGesture>(["wave", "hop", "cheer", "flip", "dance", "shake", "dizzy", "smile", "breathe", "look", "reel", "stretch", "tap"])(
    "ends %s in the resting pose with no filament left over",
    (gesture) => {
      const brix = new BrixMotion();
      const rest = { ...brix.pose };
      brix.play(gesture);
      expect(run(brix, 9)).toBe(false);
      for (const [channel, value] of Object.entries(rest)) expect(brix.pose[channel as keyof typeof rest], channel).toBeCloseTo(value, 1);
      expect(brix.eyes).toBe("Happy");
    },
  );

  it("lands on its feet when a flip is interrupted in the air", () => {
    const brix = new BrixMotion();
    brix.play("flip");
    run(brix, 0.8);
    brix.play("wave");
    expect(Math.abs(brix.pose.pitch)).toBeLessThanOrEqual(Math.PI);
    run(brix, 5);
    expect(brix.pose.pitch).toBeCloseTo(0, 1);
  });

  it("does not drop a reaction to fidget", () => {
    const brix = new BrixMotion();
    brix.play("hop");
    brix.play(idleGesture(0.99));
    run(brix, 0.4);
    expect(brix.pose.lift).toBeGreaterThan(0.1);
  });

  it("does not cheer just because an already sliced plate opens", () => {
    const brix = new BrixMotion();
    brix.setMood("proud");
    run(brix, 0.4);
    expect(brix.pose.lift).toBeCloseTo(0, 2);
  });

  it("cheers over a worried mood", () => {
    const brix = new BrixMotion();
    brix.setMood("busy");
    brix.setMood("warn");
    brix.play("cheer");
    run(brix, 0.4);
    expect(brix.pose.lift).toBeGreaterThan(0.1);
    run(brix, 3);
    expect(brix.eyes).toBe("Open");
  });

  it("survives a long pause between frames", () => {
    const brix = new BrixMotion();
    brix.play("hop");
    brix.step(30);
    expect(Object.values(brix.pose).every(Number.isFinite)).toBe(true);
  });
});
