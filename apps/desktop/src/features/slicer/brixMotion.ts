/**
 * How Brix moves: a mood sets the resting pose, short gestures play on top and
 * springs join everything, so any reaction can interrupt another. No DOM and no
 * Three.js in here; brixStage.ts draws the pose.
 */
export type BrixMood = "idle" | "proud" | "busy" | "warn" | "error" | "sleep";
export type BrixGesture = "wave" | "hop" | "cheer" | "shake" | "dizzy" | "breathe";
export type BrixEyes = "Happy" | "Open" | "Sleep" | "Cross";

/** The drawing is this much larger than the box Brix takes, so a jump or a wave is not cut. */
export const BRIX_OVERSCAN = 1.6;

const REST = {
  yaw: -0.34,
  pitch: 0,
  roll: 0,
  lift: 0,
  /** Vertical stretch; the width compensates so the volume looks constant. */
  stretch: 1,
  /** Arm angles from straight up, in radians. The right arm is on the viewer's left. */
  armL: 0.96,
  armR: 0.96,
  gazeX: 0,
  gazeY: 0,
  /** Lean of the eyes: positive looks worried. */
  worry: 0,
  /** Glow of the filament drop on the nozzle, 0..1. */
  heat: 0.35,
  /** Eyelids: 1 is open, 0 is closed. */
  lid: 1,
};
export type BrixPose = typeof REST;
type Channel = keyof BrixPose;
const CHANNELS = Object.keys(REST) as Channel[];

/** Stiffness and damping by channel; the eyes are quicker than the body. */
const QUICK: Partial<Record<Channel, [number, number]>> = { lid: [1600, 72], gazeX: [320, 30], gazeY: [320, 30], stretch: [420, 22], lift: [360, 26] };
const SOFT: [number, number] = [150, 17];

const GESTURE_SECONDS: Record<BrixGesture, number> = { wave: 1.25, hop: 0.6, cheer: 1.25, shake: 0.7, dizzy: 1.5, breathe: 1.6 };

const wave = (p: number, cycles: number) => Math.sin(p * Math.PI * 2 * cycles);
/** 0 at both ends, 1 in the middle, flat on top. */
const envelope = (p: number) => Math.min(1, Math.min(p, 1 - p) * 5);
const easeInOut = (p: number) => (p < 0.5 ? 4 * p ** 3 : 1 - (-2 * p + 2) ** 3 / 2);

/** Pointer relative to Brix, -1..1 on both axes with Y up; null when it is far away. */
export type BrixLook = { x: number; y: number } | null;

export class BrixMotion {
  readonly pose: BrixPose = { ...REST };
  eyes: BrixEyes = "Happy";
  private readonly velocity = Object.fromEntries(CHANNELS.map((c) => [c, 0])) as BrixPose;
  private mood: BrixMood = "idle";
  private look: BrixLook = null;
  private gesture: { name: BrixGesture; at: number } | null = null;
  private spin: number | null = null;
  private blinking = false;
  private clock = 0;

  setMood(mood: BrixMood): void {
    if (mood === this.mood) return;
    this.mood = mood;
    if (mood === "warn" || mood === "error") this.play("shake");
  }

  setLook(look: BrixLook): void {
    this.look = look;
  }

  play(name: BrixGesture): void {
    // Breathing is filler: it never cuts a real reaction short.
    if (name === "breathe" && this.gesture) return;
    this.gesture = { name, at: this.clock };
  }

  blink(): void {
    this.blinking = true;
  }

  /** Turned by hand: extra yaw in radians while held, null when let go. */
  hold(yaw: number | null): void {
    if (yaw === null && this.spin !== null) {
      // Let go: unwind through the nearest front, not back through every turn.
      const turns = Math.round(this.spin / (Math.PI * 2));
      this.pose.yaw -= turns * Math.PI * 2;
      if (turns !== 0) this.play("dizzy");
    }
    this.spin = yaw;
  }

  /** Advances the springs. Returns false once there is nothing left to draw. */
  step(seconds: number): boolean {
    let left = Math.min(seconds, 0.1);
    let moving = false;
    while (left > 1e-6) {
      const dt = Math.min(left, 1 / 120);
      left -= dt;
      this.clock += dt;
      moving = this.advance(dt);
    }
    return moving;
  }

  private advance(dt: number): boolean {
    const target: BrixPose = { ...REST };
    const wanted = this.aim(target);
    const gestureEyes = this.addGesture(target);

    // A new eye shape swaps in behind closed lids, as a blink.
    const eyes = gestureEyes ?? wanted;
    if (eyes !== this.eyes || this.blinking) target.lid = 0;
    if (target.lid === 0 && this.pose.lid < 0.12) {
      this.eyes = eyes;
      this.blinking = false;
    }

    let moving = this.mood === "busy" || this.gesture !== null || this.blinking || eyes !== this.eyes;
    for (const c of CHANNELS) {
      const [stiffness, damping] = QUICK[c] ?? SOFT;
      this.velocity[c] += ((target[c] - this.pose[c]) * stiffness - this.velocity[c] * damping) * dt;
      this.pose[c] += this.velocity[c] * dt;
      if (Math.abs(this.velocity[c]) > 0.004 || Math.abs(target[c] - this.pose[c]) > 0.0015) moving = true;
    }
    return moving;
  }

  /** The pose the mood and the pointer ask for. */
  private aim(target: BrixPose): BrixEyes {
    let eyes: BrixEyes = "Happy";
    if (this.mood === "busy") {
      const t = this.clock;
      // Prints along: nods over the layers and moves the arms like a gantry.
      target.pitch = 0.16 + Math.sin(t * 5.2) * 0.035;
      target.yaw = -0.2 + Math.sin(t * 1.7) * 0.3;
      target.armL = 1.35 + Math.sin(t * 5.2) * 0.22;
      target.armR = 1.35 - Math.sin(t * 5.2) * 0.22;
      target.gazeX = Math.sin(t * 1.7) * 0.06;
      target.gazeY = -0.07;
      target.heat = 0.8 + Math.sin(t * 6) * 0.2;
      eyes = "Open";
    } else if (this.mood === "warn") {
      target.roll = 0.07;
      target.armL = target.armR = 1.75;
      target.worry = 0.42;
      eyes = "Open";
    } else if (this.mood === "error") {
      target.pitch = 0.12;
      target.armL = target.armR = 2.35;
      target.heat = 0;
      eyes = "Cross";
    } else if (this.mood === "sleep") {
      target.pitch = 0.14;
      target.roll = -0.06;
      target.armL = target.armR = 2.3;
      target.heat = 0;
      eyes = "Sleep";
    }

    if (this.look && this.mood !== "sleep") {
      target.yaw = this.look.x * 0.62;
      target.pitch = -this.look.y * 0.3;
      target.gazeX = this.look.x * 0.09;
      target.gazeY = this.look.y * 0.07;
      if (eyes === "Happy") eyes = "Open";
    }
    if (this.spin !== null) {
      target.yaw = REST.yaw + this.spin;
      target.armL = target.armR = 1.5;
      eyes = "Open";
    }
    return eyes;
  }

  /** Adds the running gesture to the target; returns the eyes it needs, if any. */
  private addGesture(target: BrixPose): BrixEyes | null {
    if (!this.gesture) return null;
    const p = (this.clock - this.gesture.at) / GESTURE_SECONDS[this.gesture.name];
    if (p >= 1) {
      // The cheer ends one full turn ahead; that is the same place.
      if (this.gesture.name === "cheer") this.pose.yaw -= Math.PI * 2;
      this.gesture = null;
      return null;
    }
    const k = envelope(p);
    switch (this.gesture.name) {
      case "wave":
        target.armL = 0.35 + wave(p, 3) * 0.42 * k;
        target.roll += 0.08 * k;
        return "Happy";
      case "hop":
        target.lift += p < 0.2 ? 0 : Math.sin(((p - 0.2) / 0.8) * Math.PI) * 0.42;
        target.stretch = p < 0.2 ? 0.84 : p < 0.6 ? 1.1 : 0.97;
        target.armL = target.armR = 0.5;
        return "Happy";
      case "cheer": {
        target.lift += p < 0.14 ? 0 : Math.abs(Math.sin(((p - 0.14) / 0.86) * Math.PI * 2)) * 0.4 * (1 - p * 0.35);
        target.stretch = p < 0.14 ? 0.8 : 1.06;
        target.yaw += easeInOut(Math.min(1, p / 0.7)) * Math.PI * 2;
        target.armL = 0.3 + wave(p, 4) * 0.25;
        target.armR = 0.3 - wave(p, 4) * 0.25;
        target.heat = 1;
        return "Happy";
      }
      case "breathe":
        target.lift += Math.sin(p * Math.PI) * 0.09;
        target.roll += wave(p, 1) * 0.03;
        return null;
      case "shake":
        target.yaw += wave(p, 2) * 0.35 * k;
        return null;
      case "dizzy":
        target.roll += wave(p, 2) * 0.16 * (1 - p);
        target.armL = target.armR = 1.7;
        return "Cross";
    }
  }
}
