/**
 * How Brix moves: a mood sets the resting pose, short gestures play on top and
 * springs join everything, so any reaction can interrupt another. No DOM and no
 * Three.js in here; brixStage.ts draws the pose.
 */
export type BrixMood = "idle" | "proud" | "busy" | "warn" | "error" | "sleep" | "print";
export type BrixGesture =
  | "wave"
  | "hop"
  | "cheer"
  | "flip"
  | "dance"
  | "shake"
  | "dizzy"
  | "smile"
  // Small things he does on his own while nothing happens.
  | "breathe"
  | "look"
  | "reel"
  | "stretch"
  | "tap"
  | "doze";

const FILLERS: BrixGesture[] = ["breathe", "look", "reel", "stretch", "tap"];
/** Something to do while idle; `random` is 0..1. */
export const idleGesture = (random: number): BrixGesture => FILLERS[Math.min(FILLERS.length - 1, Math.floor(random * FILLERS.length))]!;
export type BrixEyes = "Happy" | "Open" | "Sleep" | "Cross";

/** The drawing is this much larger than the box Brix takes, so a jump or a wave is not cut. */
export const BRIX_OVERSCAN = 1.6;

const REST = {
  yaw: -0.34,
  pitch: 0,
  roll: 0,
  lift: 0,
  /** Steps to the side. */
  shift: 0,
  /** Vertical stretch; the width compensates so the volume looks constant. */
  stretch: 1,
  /** Arm angles from straight up, in radians. The right arm is on the viewer's left. */
  armL: 0.96,
  armR: 0.96,
  /** Arms swung forward, in radians. */
  reachL: 0,
  reachR: 0,
  gazeX: 0,
  gazeY: 0,
  /** Lean of the eyes: positive looks worried. */
  worry: 0,
  /** Glow of the filament drop on the nozzle, 0..1. */
  heat: 0.35,
  /** Eyelids: 1 is open, 0 is closed. */
  lid: 1,
  /** His right hand flies from the shoulder (0) to the nozzle (1). */
  tap: 0,
  /** Closes only his left eye. */
  wink: 0,
  /** Mouth size. */
  mouth: 1,
  /** How much filament streams out of the nozzle, 0..1, and how much of its start is gone. */
  strand: 0,
  strandTail: 0,
  /** Where it goes: 0 waves over the head, 1 winds around the body. */
  wrap: 0,
  /** The nozzle trails behind the body, as if on a spring. */
  bobX: 0,
  bobZ: 0,
};
export type BrixPose = typeof REST;
type Channel = keyof BrixPose;
const CHANNELS = Object.keys(REST) as Channel[];

/** Stiffness and damping by channel; the eyes are quicker than the body. */
const QUICK: Partial<Record<Channel, [number, number]>> = { lid: [1600, 72], gazeX: [320, 30], gazeY: [320, 30], stretch: [420, 30], lift: [380, 27], wink: [1400, 66], mouth: [420, 24], strand: [90, 19], strandTail: [90, 19], armL: [240, 21], armR: [240, 21], reachL: [200, 21], reachR: [200, 21], tap: [220, 24], bobX: [240, 9], bobZ: [240, 9] };
const SOFT: [number, number] = [150, 17];

const GESTURE_SECONDS: Record<BrixGesture, number> = {
  wave: 1.7,
  hop: 0.85,
  cheer: 1.75,
  flip: 1.6,
  dance: 1.8,
  shake: 0.9,
  dizzy: 1.8,
  smile: 1.4,
  breathe: 1.8,
  look: 2.3,
  reel: 2.6,
  stretch: 2.1,
  tap: 1.5,
  doze: 2.6,
};
/** Turns a gesture ends ahead by: a full one, which is the same place. */
const TURN = Math.PI * 2;

const wave = (p: number, cycles: number) => Math.sin(p * Math.PI * 2 * cycles);
/** 0 at both ends, 1 in the middle, flat on top. */
const envelope = (p: number) => Math.min(1, Math.min(p, 1 - p) * 5);
/** Follows [time, value] stops with a smooth step between each two. */
function stops(p: number, ...points: [number, number][]): number {
  let [t0, v0] = points[0]!;
  if (p <= t0) return v0;
  for (const [t, v] of points) {
    if (p < t) {
      const k = (p - t0) / (t - t0);
      return v0 + (v - v0) * k * k * (3 - 2 * k);
    }
    [t0, v0] = [t, v];
  }
  return v0;
}
/** Height of a jump between two moments: up fast, floats, down fast. */
const jump = (p: number, from: number, to: number) => (p <= from || p >= to ? 0 : Math.sin(((p - from) / (to - from)) * Math.PI));

/** Pointer relative to Brix, -1..1 on both axes with Y up; null when it is far away. */
export type BrixLook = { x: number; y: number } | null;

/** The same angle within half a turn of the front. */
const unwind = (angle: number) => angle - Math.round(angle / TURN) * TURN;

export class BrixMotion {
  readonly pose: BrixPose = { ...REST };
  eyes: BrixEyes = "Happy";
  /** How far the spool has turned, in radians. It only ever goes on. */
  reel = 0;
  /** Seconds of motion so far; the filament waves with it. */
  clock = 0;
  private readonly velocity = Object.fromEntries(CHANNELS.map((c) => [c, 0])) as BrixPose;
  private mood: BrixMood = "idle";
  private look: BrixLook = null;
  private gesture: { name: BrixGesture; at: number } | null = null;
  private spin: number | null = null;
  private blinking = false;

  setMood(mood: BrixMood): void {
    if (mood === this.mood) return;
    this.mood = mood;
    if (mood === "warn" || mood === "error") this.play("shake");
  }

  setLook(look: BrixLook): void {
    this.look = look;
  }

  play(name: BrixGesture): void {
    // Fillers never cut a real reaction short.
    if (this.gesture && (name === "doze" || FILLERS.includes(name))) return;
    this.finish();
    this.gesture = { name, at: this.clock };
  }

  /** Takes back the full turn of a gesture that ends or is cut in the air. */
  private finish(): void {
    const name = this.gesture?.name;
    this.gesture = null;
    if (name === "cheer") this.pose.yaw = unwind(this.pose.yaw);
    if (name === "flip") this.pose.pitch = unwind(this.pose.pitch);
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

    // The nozzle lags behind and swings back, more the harder he moves.
    const v = this.velocity;
    target.bobZ += Math.max(-0.4, Math.min(0.4, v.roll * 0.16 + v.shift * 0.12 - v.yaw * 0.035));
    target.bobX += Math.max(-0.4, Math.min(0.4, -v.pitch * 0.05 + v.lift * 0.035));
    this.reel += dt * ((this.mood === "print" ? 5 : this.pose.strand * 5) + Math.abs(v.strand) * 3 + (this.gesture?.name === "reel" ? 6 : 0));

    let moving = this.mood === "busy" || this.mood === "print" || this.gesture !== null || this.blinking || eyes !== this.eyes;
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
      // Lets the filament dance over his head and leans with it, conducting.
      const swing = Math.sin(t * 2.1);
      target.pitch = 0.05 + Math.sin(t * 4.2) * 0.045;
      target.yaw = -0.12 + swing * 0.26;
      target.roll = -swing * 0.09;
      target.shift = swing * 0.08;
      target.lift = 0.05 + Math.abs(Math.cos(t * 2.1)) * 0.07;
      target.armL = 1.05 - swing * 0.5;
      target.armR = 1.05 + swing * 0.5;
      target.reachL = 0.35 + Math.sin(t * 4.2) * 0.25;
      target.reachR = 0.35 - Math.sin(t * 4.2) * 0.25;
      target.gazeX = swing * 0.07;
      target.gazeY = 0.05;
      target.heat = 0.85 + Math.sin(t * 6) * 0.15;
      target.strand = 1;
      eyes = "Open";
    } else if (this.mood === "print") {
      // Beside the part, with both hands on the job and his eyes on the nozzle.
      target.yaw = 0.1 + Math.sin(this.clock * 0.9) * 0.1;
      target.pitch = 0.05 + Math.sin(this.clock * 2.6) * 0.035;
      target.roll = Math.sin(this.clock * 1.3) * 0.06;
      target.armL = 1.25 + Math.sin(this.clock * 3.2) * 0.34;
      target.armR = 1.25 + Math.sin(this.clock * 3.2 + 1.8) * 0.34;
      target.reachL = 0.55 + Math.cos(this.clock * 3.2) * 0.3;
      target.reachR = 0.4 + Math.cos(this.clock * 3.2 + 1.8) * 0.3;
      target.gazeX = 0.075;
      target.gazeY = -0.055;
      target.heat = 1;
      eyes = "Open";
    } else if (this.mood === "warn") {
      target.roll = 0.07;
      target.armL = target.armR = 1.75;
      target.reachL = target.reachR = 0.5;
      target.worry = 0.42;
      eyes = "Open";
    } else if (this.mood === "error") {
      target.pitch = 0.12;
      target.armL = target.armR = 2.35;
      target.heat = 0;
      eyes = "Cross";
    } else if (this.mood === "sleep") {
      target.pitch = 0.16;
      target.roll = -0.09;
      target.stretch = 0.97;
      target.armL = target.armR = 2.3;
      target.heat = 0;
      eyes = "Sleep";
    }

    if (this.look && this.mood !== "sleep" && this.mood !== "print") {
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
      this.finish();
      return null;
    }
    const k = envelope(p);
    switch (this.gesture.name) {
      case "wave": {
        // Dips away first, throws the arm up, and signs off with a wink.
        const wag = wave(p, 4) * k;
        target.armL = stops(p, [0, 0.96], [0.12, 1.7], [0.24, 0.3], [0.8, 0.3], [1, 0.96]) + (p > 0.2 ? wag * 0.42 : 0);
        target.reachL = 0.35 * k;
        target.armR = 0.96 + 0.75 * k;
        target.roll += stops(p, [0, 0], [0.12, -0.08], [0.26, 0.13], [0.8, 0.1], [1, 0]) - wag * 0.03;
        target.shift += 0.07 * k;
        target.stretch = stops(p, [0, 1], [0.12, 0.9], [0.24, 1.07], [0.4, 1], [1, 1]);
        target.wink = p > 0.66 && p < 0.86 ? 1 : 0;
        target.mouth = 1 + 0.3 * k;
        return p < 0.5 ? "Happy" : "Open";
      }
      case "hop":
        target.lift += jump(p, 0.2, 0.68) * 0.55 + jump(p, 0.76, 0.96) * 0.08;
        target.stretch = stops(p, [0, 1], [0.16, 0.76], [0.24, 0.8], [0.36, 1.16], [0.55, 1.02], [0.68, 1.06], [0.76, 0.82], [1, 1]);
        target.armL = target.armR = stops(p, [0, 0.96], [0.16, 2.3], [0.36, 0.15], [0.62, 0.5], [0.76, 1.7], [1, 0.96]);
        target.reachL = target.reachR = p < 0.2 ? -0.4 : 0;
        target.mouth = 1.25;
        return "Happy";
      case "cheer":
        // Winds up, leaps through a full turn while the filament winds around him, lands and pumps his fists.
        target.lift += jump(p, 0.13, 0.5) * 0.62 + jump(p, 0.56, 0.72) * 0.2 + jump(p, 0.75, 0.9) * 0.12;
        target.stretch = stops(p, [0, 1], [0.1, 0.72], [0.15, 0.78], [0.24, 1.18], [0.42, 1.02], [0.5, 1.06], [0.56, 0.8], [0.66, 1.06], [0.74, 0.92], [1, 1]);
        target.yaw += stops(p, [0, 0], [0.1, -0.35], [0.52, TURN + 0.12], [0.7, TURN], [1, TURN]);
        target.roll += p > 0.52 ? wave(p, 3) * 0.09 * (1 - p) * 2 : 0;
        target.armL = stops(p, [0, 0.96], [0.1, 2.4], [0.24, 0.12], [0.5, 0.5], [1, 0.4]) + (p > 0.52 ? wave(p, 5) * 0.4 * k : 0);
        target.armR = stops(p, [0, 0.96], [0.1, 2.4], [0.24, 0.12], [0.5, 0.5], [1, 0.4]) - (p > 0.52 ? wave(p, 5) * 0.4 * k : 0);
        target.strand = stops(p, [0.08, 0], [0.45, 1], [1, 1]);
        target.strandTail = stops(p, [0.48, 0], [0.88, 1], [1, 1]);
        target.wrap = 1;
        target.heat = 1;
        target.mouth = 1.4;
        return "Happy";
      case "flip":
        // A back flip: tucks, turns over at the top and sticks the landing.
        target.lift += jump(p, 0.16, 0.62) * 0.85 + jump(p, 0.7, 0.84) * 0.1;
        target.pitch += stops(p, [0, 0], [0.13, 0.22], [0.22, 0], [0.6, -TURN], [0.66, 0.14 - TURN], [0.8, -TURN], [1, -TURN]);
        target.stretch = stops(p, [0, 1], [0.13, 0.7], [0.18, 0.76], [0.28, 1.16], [0.4, 0.92], [0.58, 1.08], [0.66, 0.76], [0.8, 1.04], [1, 1]);
        target.armL = target.armR = stops(p, [0, 0.96], [0.13, 2.4], [0.26, 0.15], [0.42, 1.9], [0.62, 1.2], [0.76, 0.3], [0.92, 0.3], [1, 0.96]);
        target.reachL = target.reachR = stops(p, [0, 0], [0.26, 0], [0.42, 0.9], [0.62, 0], [1, 0]);
        target.heat = 1;
        target.mouth = 1.35;
        return "Happy";
      case "dance": {
        // Two steps each way, one arm up at a time, with the filament waving above.
        const beat = wave(p, 2) * k;
        target.shift += beat * 0.34;
        target.roll -= beat * 0.2;
        target.yaw += beat * 0.45 + 0.3 * k;
        target.lift += Math.abs(wave(p, 2)) * 0.2 * k;
        target.stretch = 1 + (Math.abs(wave(p, 2)) - 0.5) * 0.16 * k;
        target.armL = 0.96 + (beat > 0 ? -0.8 : 0.7) * Math.abs(beat);
        target.armR = 0.96 + (beat > 0 ? 0.7 : -0.8) * Math.abs(beat);
        target.strand = stops(p, [0, 0], [0.3, 1], [1, 1]);
        target.strandTail = stops(p, [0.62, 0], [0.95, 1], [1, 1]);
        target.heat = 1;
        target.mouth = 1.3;
        return "Happy";
      }
      case "shake":
        // Startled first, then a firm no.
        target.lift += jump(p, 0, 0.3) * 0.2;
        target.stretch = stops(p, [0, 1], [0.12, 1.12], [0.3, 0.9], [0.45, 1], [1, 1]);
        target.yaw += p > 0.25 ? wave((p - 0.25) / 0.75, 2.5) * 0.42 * k : 0;
        target.armL = target.armR = 0.96 + 0.45 * k;
        target.reachL = target.reachR = 0.8 * k;
        return p < 0.3 ? "Open" : null;
      case "dizzy": {
        // Goes round like a coin that is about to fall.
        const fade = (1 - p) ** 1.3;
        const a = p * TURN * 2.5;
        target.roll += Math.sin(a) * 0.26 * fade;
        target.pitch += Math.cos(a) * 0.2 * fade;
        target.shift += Math.sin(a) * 0.12 * fade;
        target.armL = 1.7 + Math.sin(a) * 0.4 * fade;
        target.armR = 1.7 - Math.sin(a) * 0.4 * fade;
        return p < 0.85 ? "Cross" : "Open";
      }
      case "smile":
        // Looks up from the work for a moment.
        target.gazeX = target.gazeY = 0;
        target.yaw -= 0.4 * k;
        target.pitch -= 0.1 * k;
        target.roll += 0.1 * k;
        target.armL = 0.96 + (0.45 - 0.96) * k + wave(p, 3) * 0.2 * k;
        target.mouth = 1 + 0.35 * k;
        return "Happy";
      case "breathe":
        target.lift += Math.sin(p * Math.PI) * 0.09;
        target.stretch = 1 + Math.sin(p * Math.PI) * 0.035;
        target.roll += wave(p, 1) * 0.03;
        target.armL = target.armR = 0.96 + Math.sin(p * Math.PI) * 0.16;
        return null;
      case "look": {
        // The eyes go first and the body follows.
        const eyes = stops(p, [0, 0], [0.08, -1], [0.42, -1], [0.5, 1], [0.84, 1], [0.94, 0], [1, 0]);
        const body = stops(p, [0.06, 0], [0.24, -1], [0.46, -1], [0.66, 1], [0.86, 1], [1, 0]);
        target.gazeX = eyes * 0.1;
        target.gazeY = 0.03 * k;
        target.yaw += body * 0.42;
        target.roll += body * 0.05;
        return "Open";
      }
      case "reel": {
        // Turns to check how much filament is left on his back.
        const turned = stops(p, [0, 0], [0.24, 1], [0.72, 1], [1, 0]);
        target.yaw -= turned * 1.9;
        target.roll += turned * 0.06;
        target.gazeX = -0.1 * turned;
        target.armR = 0.96 + turned * 0.5;
        target.reachR = -0.7 * turned;
        return "Open";
      }
      case "stretch":
        target.stretch = stops(p, [0, 1], [0.15, 0.93], [0.4, 1.12], [0.7, 1.12], [0.84, 0.95], [1, 1]);
        target.armL = target.armR = stops(p, [0, 0.96], [0.15, 1.6], [0.4, 0.12], [0.7, 0.12], [0.86, 1.4], [1, 0.96]);
        target.pitch -= stops(p, [0.15, 0], [0.4, 0.16], [0.7, 0.16], [1, 0]);
        target.roll += p > 0.3 && p < 0.75 ? wave(p, 4) * 0.04 : 0;
        target.mouth = stops(p, [0.2, 1], [0.4, 1.5], [0.7, 1.5], [0.85, 1]);
        return p > 0.22 && p < 0.78 ? "Sleep" : null;
      case "tap": {
        // Raps the nozzle twice to clear it; it swings and lights up.
        const knock = Math.max(jump(p, 0.3, 0.44), jump(p, 0.48, 0.62));
        target.armR = stops(p, [0, 0.96], [0.24, -0.75], [0.66, -0.75], [0.9, 0.96], [1, 0.96]) - knock * 0.6;
        target.tap = stops(p, [0, 0], [0.24, 1], [0.66, 1], [0.92, 0]);
        target.roll -= 0.08 * k;
        target.gazeX = -0.04 * k;
        target.gazeY = 0.09 * k;
        target.bobZ -= knock * 0.55;
        target.heat = p > 0.4 ? 1 : 0.35;
        return "Open";
      }
      case "doze":
        // The head sinks, he catches himself, and sleeps on.
        target.pitch += stops(p, [0, 0], [0.6, 0.2], [0.68, -0.12], [1, 0]);
        target.stretch = stops(p, [0, 0.97], [0.6, 0.93], [0.68, 1.04], [1, 0.97]);
        target.lift += p > 0.62 && p < 0.75 ? 0.05 : 0;
        return null;
    }
  }
}
