// Runs in the page record.mjs opens. Reuses the app's own Brix, so the setup never shows an old one.
import "@fontsource-variable/inter";
import { type Camera, Color, type MeshStandardMaterial, Vector3 } from "three";
import { BrixMotion, type BrixGesture, type BrixMood } from "@/features/slicer/brixMotion";
import { loadBrixStage } from "@/features/slicer/brixStage";

const FPS = 30;
const LAYERS = 24;
const LAYER = 0.62;

interface Clip {
  mood?: BrixMood;
  gesture?: BrixGesture;
  /** Seconds that play before the recording, for a loop that starts in full swing. */
  warmUp?: number;
  seconds: number;
}
const CLIPS: Record<string, Clip> = {
  hello: { gesture: "wave", seconds: 2.1 },
  idle: { gesture: "breathe", seconds: 2.2 },
  print: { mood: "print", warmUp: 1.4, seconds: 2 },
  cheer: { gesture: "cheer", seconds: 2.1 },
  worry: { mood: "warn", warmUp: 1.6, seconds: 0.1 },
};

const word = document.querySelector<HTMLElement>("#word")!;
const bed = document.querySelector<HTMLElement>("#bed")!;

/** Shows only the plate, or only the name printed up to `layer`. */
function plate(layer: number | null) {
  bed.classList.toggle("sheet", layer === null);
  word.querySelectorAll("span:not(.base)").forEach((s) => s.remove());
  if (layer === null) return;
  const add = (z: number, style: string) => {
    const s = document.createElement("span");
    s.textContent = "Brixell";
    s.setAttribute("style", `transform:translateZ(${z}px);${style}`);
    word.append(s);
  };
  if (layer === 0) return add(0, "color:rgb(140 178 255 / 0.2)");
  for (let i = 0; i < layer; i++) add(i * LAYER, `color:${i % 3 === 2 ? "#2459d6" : "#1f4fc4"}`);
  add(layer * LAYER, `color:${layer === LAYERS ? "#6ea0ff" : "#8fb6ff"}`);
}

/** Where the filament lands on the page for a layer: the left and right end of the name. */
function ends(layer: number) {
  return ["0%", "100%"].map((left) => {
    const m = document.createElement("span");
    m.className = "mark";
    m.style.cssText = `left:${left};transform:translateZ(${layer * LAYER}px)`;
    word.append(m);
    const r = m.getBoundingClientRect();
    m.remove();
    return [r.left, r.top];
  });
}

async function brix(name: string, size: number) {
  const stage = (await loadBrixStage())! as unknown as { rig: { setFilament(c: Color): void; tip: { getWorldPosition(v: Vector3): Vector3 } }; strandMesh: { material: MeshStandardMaterial }; camera: Camera; draw(c: HTMLCanvasElement, m: BrixMotion): void };
  const filament = new Color("#5b91ff");
  stage.rig.setFilament(filament);
  stage.strandMesh.material.color.copy(filament);
  stage.strandMesh.material.emissive.copy(filament);
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = size;
  const clip = CLIPS[name]!;
  const motion = new BrixMotion();
  for (let i = 0; i < 240; i++) motion.step(1 / 60);
  if (clip.mood) motion.setMood(clip.mood);
  if (clip.gesture) motion.play(clip.gesture);
  for (let i = 0; i < (clip.warmUp ?? 0) * 120; i++) motion.step(1 / 120);
  const frames: { png: string; tip: [number, number] }[] = [];
  const v = new Vector3();
  for (let i = 0; i < Math.round(clip.seconds * FPS); i++) {
    stage.draw(canvas, motion);
    stage.rig.tip.getWorldPosition(v).project(stage.camera);
    frames.push({ png: canvas.toDataURL("image/png"), tip: [(v.x + 1) / 2, (1 - v.y) / 2] });
    motion.step(1 / FPS);
  }
  return frames;
}

Object.assign(window, { art: { clips: Object.keys(CLIPS), layers: LAYERS, fps: FPS, plate, ends, brix, ready: document.fonts.load("700 74px 'Inter Variable'") } });
