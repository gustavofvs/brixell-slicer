import { useEffect, useMemo, useState } from "react";
import { STLLoader } from "three/examples/jsm/loaders/STLLoader.js";
import type { BedModel } from "./bedModels";
import { BackSide, type Box3, type BufferGeometry, CanvasTexture, ExtrudeGeometry, Shape, SRGBColorSpace } from "three";
import type { Box } from "../geometry";
import type { SceneTheme } from "./sceneTheme";
import { useBelow } from "./useBelow";

interface Props {
  size: [number, number];
  maxHeight: number;
  /** "Placa 1", printed at the back-left corner. */
  plateName: string;
  /** Printed at the back-right corner, "01" for the first plate. */
  plateNumber?: number;
  /** The print volume box; only the open plate shows it. */
  showVolume?: boolean;
  /** With other plates beside it: the open one has its name on a tag in the color of the app, the closed ones fade. */
  place?: "only" | "open" | "closed";
  /** The printer's plate, with its name and the places it cannot print; null draws a plain sheet. */
  model?: BedModel | null;
  scene: SceneTheme;
}

const PX_PER_MM = 4;
const MAX_TEX_PX = 1400;
/** A front lip at least this deep (mm) has room for the printer's name. */
const LIP_FOR_TEXT = 9;
const FONT = 'ui-sans-serif, -apple-system, "Segoe UI", sans-serif';
const MAX_BED_TEX_CACHE = 4;

// Shared LRU caches across plates, previews and tab switches; disposed when the last WebGL context unmounts.
const plateTexCache = new Map<string, CanvasTexture>();
const stlCache = new Map<string, Promise<BufferGeometry | null>>();
const svgTexCache = new Map<string, Promise<CanvasTexture | null>>();
let speckleCanvas: HTMLCanvasElement | null = null;
let activeBedContexts = 0;

function lruGet<K, V>(map: Map<K, V>, key: K): V | undefined {
  const val = map.get(key);
  if (val !== undefined) {
    map.delete(key);
    map.set(key, val);
  }
  return val;
}

function lruSetTex(map: Map<string, CanvasTexture>, key: string, tex: CanvasTexture): void {
  const existing = map.get(key);
  if (existing && existing !== tex) existing.dispose();
  map.delete(key);
  map.set(key, tex);
  while (map.size > MAX_BED_TEX_CACHE) {
    const oldestKey = map.keys().next().value;
    if (oldestKey === undefined) break;
    map.get(oldestKey)?.dispose();
    map.delete(oldestKey);
  }
}

function lruSetAsyncTex(map: Map<string, Promise<CanvasTexture | null>>, key: string, promise: Promise<CanvasTexture | null>): void {
  map.delete(key);
  map.set(key, promise);
  while (map.size > MAX_BED_TEX_CACHE) {
    const oldestKey = map.keys().next().value;
    if (oldestKey === undefined) break;
    const evicted = map.get(oldestKey);
    map.delete(oldestKey);
    void evicted?.then((tex) => tex?.dispose());
  }
}

/** Retains shared bed GPU caches while a WebGL canvas is mounted. */
export function retainBedContext(): void {
  activeBedContexts += 1;
}

/** Releases shared bed GPU caches once the last WebGL canvas unmounts. */
export function releaseBedContext(): void {
  activeBedContexts = Math.max(0, activeBedContexts - 1);
  if (activeBedContexts > 0) return;
  for (const tex of plateTexCache.values()) tex.dispose();
  plateTexCache.clear();
  for (const promise of svgTexCache.values()) {
    void promise.then((tex) => tex?.dispose());
  }
  svgTexCache.clear();
  for (const promise of stlCache.values()) {
    void promise.then((geo) => geo?.dispose());
  }
  stlCache.clear();
  speckleCanvas = null;
}

function getSpeckleCanvas(): HTMLCanvasElement | null {
  if (typeof document === "undefined") return null;
  if (speckleCanvas) return speckleCanvas;
  const c = document.createElement("canvas");
  c.width = 64;
  c.height = 64;
  const ctx = c.getContext("2d");
  if (!ctx) return null;
  let seed = 11;
  const rand = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  for (let i = 0; i < 68; i++) {
    const a = rand() * 0.08;
    ctx.fillStyle = rand() > 0.5 ? `rgba(255,255,255,${a})` : `rgba(0,0,0,${a * 1.6})`;
    ctx.fillRect(rand() * 64, rand() * 64, 1.2, 1.2);
  }
  speckleCanvas = c;
  return c;
}

function loadBedStl(url: string): Promise<BufferGeometry | null> {
  const existing = stlCache.get(url);
  if (existing) return existing;
  const promise = fetch(url)
    .then((r) => r.arrayBuffer())
    .then((buf) => {
      const g = new STLLoader().parse(buf);
      g.computeVertexNormals();
      g.computeBoundingBox();
      return g;
    })
    .catch(() => {
      stlCache.delete(url);
      return null;
    });
  stlCache.set(url, promise);
  return promise;
}

function loadBedSvgTexture(url: string): Promise<CanvasTexture | null> {
  const existing = lruGet(svgTexCache, url);
  if (existing) return existing;
  const promise = new Promise<CanvasTexture | null>((resolve) => {
    const img = new Image();
    img.onload = () => {
      // Drawn 2x bigger so printed marks stay sharp while using 4x less memory and time than 4x.
      const c = document.createElement("canvas");
      c.width = Math.max(1, img.width * 2);
      c.height = Math.max(1, img.height * 2);
      c.getContext("2d")?.drawImage(img, 0, 0, c.width, c.height);
      resolve(finish(c));
    };
    img.onerror = () => {
      svgTexCache.delete(url);
      resolve(null);
    };
    img.src = url;
  });
  lruSetAsyncTex(svgTexCache, url, promise);
  return promise;
}

function roundedRect(x: number, y: number, w: number, h: number, r: number): Shape {
  const s = new Shape();
  s.moveTo(x + r, y);
  s.lineTo(x + w - r, y);
  s.quadraticCurveTo(x + w, y, x + w, y + r);
  s.lineTo(x + w, y + h - r);
  s.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  s.lineTo(x + r, y + h);
  s.quadraticCurveTo(x, y + h, x, y + h - r);
  s.lineTo(x, y + r);
  s.quadraticCurveTo(x, y, x + r, y);
  return s;
}

/** Rounded rectangle with two half-round locating notches cut into the back edge. */
function sheetOutline(x: number, y: number, w: number, h: number, r: number): Shape {
  const s = new Shape();
  const top = y + h;
  const notch = 4.5;
  s.moveTo(x + r, y);
  s.lineTo(x + w - r, y);
  s.quadraticCurveTo(x + w, y, x + w, y + r);
  s.lineTo(x + w, top - r);
  s.quadraticCurveTo(x + w, top, x + w - r, top);
  for (const cx of [x + w * 0.72, x + w * 0.28]) {
    s.lineTo(cx + notch, top);
    s.absarc(cx, top, notch, 0, Math.PI, true);
  }
  s.lineTo(x + r, top);
  s.quadraticCurveTo(x, top, x, top - r);
  s.lineTo(x, y + r);
  s.quadraticCurveTo(x, y, x + r, y);
  return s;
}

interface Print {
  w: number;
  d: number;
  /** Line along the front edge ("" leaves it out: it goes on the plate's lip, or the maker's print has it). */
  text: string;
  round: boolean;
  blocked: Box[];
}

/**
 * Textured PEI sheet drawn once into a canvas: graphite base with fine
 * speckles, a grid every 10 mm (stronger every 50 mm), hatching where the
 * printer cannot print and a line of text along the front edge, like a real
 * spring-steel plate. Layout follows Anycubic Slicer Next and Orca; colors
 * are Brixell's own.
 */
function plateTexture({ w, d, text, round, blocked }: Print, look: SceneTheme["plate"]): CanvasTexture | null {
  if (typeof document === "undefined") return null;
  const key = JSON.stringify([w, d, text, round, blocked, look.top, look.bottom, look.major, look.minor, look.text]);
  const cached = lruGet(plateTexCache, key);
  if (cached) return cached;
  const canvas = document.createElement("canvas");
  // The biggest beds (420 mm) would take four times the memory of a small one for no sharper lines.
  const px = Math.min(PX_PER_MM, MAX_TEX_PX / Math.max(w, d));
  canvas.width = Math.round(w * px);
  canvas.height = Math.round(d * px);
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;
  const W = canvas.width;
  const H = canvas.height;

  // Lit from the middle and darker towards the edges, so the eye rests where the print goes.
  const g = ctx.createRadialGradient(W / 2, H / 2, 0, W / 2, H / 2, Math.hypot(W, H) / 2);
  g.addColorStop(0, look.top);
  g.addColorStop(1, look.bottom);
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, W, H);

  // PEI texture: repeatable 64×64 speckle tile painted in one fillRect.
  const tile = getSpeckleCanvas();
  if (tile) {
    const pattern = ctx.createPattern(tile, "repeat");
    if (pattern) {
      ctx.fillStyle = pattern;
      ctx.fillRect(0, 0, W, H);
    }
  }

  // Grid. Canvas Y runs down and bed Y runs up, so rows are mirrored. A round bed has its zero in the middle.
  const lines = (size: number, draw: (at: number) => void) => {
    const zero = round ? size / 2 : 0;
    for (let k = Math.ceil(-zero / 10); k * 10 + zero <= size; k++) {
      const major = k % 5 === 0;
      ctx.strokeStyle = major ? look.major : look.minor;
      ctx.lineWidth = major ? 2 : 1;
      ctx.beginPath();
      draw((k * 10 + zero) * px);
      ctx.stroke();
    }
  };
  lines(w, (x) => {
    ctx.moveTo(x, 0);
    ctx.lineTo(x, H);
  });
  lines(d, (y) => {
    ctx.moveTo(0, H - y);
    ctx.lineTo(W, H - y);
  });

  if (blocked.length > 0) {
    ctx.save();
    ctx.beginPath();
    for (const b of blocked) ctx.rect(b.minX * px, H - b.maxY * px, (b.maxX - b.minX) * px, (b.maxY - b.minY) * px);
    ctx.clip();
    ctx.fillStyle = "rgba(0,0,0,0.28)";
    ctx.fillRect(0, 0, W, H);
    ctx.restore();
    // A strip along the edge is too thin for hatching: it only gets darker.
    ctx.save();
    ctx.beginPath();
    for (const b of blocked) {
      if (Math.min(b.maxX - b.minX, b.maxY - b.minY) >= 6) ctx.rect(b.minX * px, H - b.maxY * px, (b.maxX - b.minX) * px, (b.maxY - b.minY) * px);
    }
    ctx.clip();
    ctx.strokeStyle = look.major;
    ctx.lineWidth = 0.7 * px;
    ctx.beginPath();
    for (let x = -H; x < W; x += 4 * px) {
      ctx.moveTo(x, H);
      ctx.lineTo(x + H, 0);
    }
    ctx.stroke();
    ctx.restore();
  }

  // Printed text on the front edge, with a rule on each side; on a round bed only the name fits.
  if (text && round) {
    ctx.font = `600 ${9 * px}px ${FONT}`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillStyle = look.text;
    ctx.fillText(text, W / 2, H - 0.07 * H);
  } else if (text) {
    const y = H - 5 * px;
    ctx.font = `600 ${4.4 * px}px ${FONT}`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillStyle = look.text;
    ctx.fillText(text, W / 2, y);
    const half = ctx.measureText(text).width / 2 + 4 * px;
    ctx.strokeStyle = look.major;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(8 * px, y);
    ctx.lineTo(W / 2 - half, y);
    ctx.moveTo(W / 2 + half, y);
    ctx.lineTo(W - 8 * px, y);
    ctx.stroke();
  }

  const tex = finish(canvas);
  lruSetTex(plateTexCache, key, tex);
  return tex;
}

function finish(canvas: HTMLCanvasElement): CanvasTexture {
  const tex = new CanvasTexture(canvas);
  tex.colorSpace = SRGBColorSpace;
  tex.anisotropy = 8;
  return tex;
}

/**
 * Where a plate's model goes on the bed. Bambu Lab draws its plates from the
 * bed's corner, the others from its centre, and some are a hair off to a side.
 */
function platePosition(box: Box3, w: number, d: number): [number, number] {
  const cornered = box.min.x > -w / 4;
  return cornered ? [w / 2 - (box.min.x + box.max.x) / 2, 0] : [w / 2, d / 2];
}

/** The widest solid stretch of a plate along the line `y`: the lip has holes and is not always in the middle. */
function solidStretch(geometry: BufferGeometry, y: number): [number, number] | null {
  const p = geometry.getAttribute("position");
  const spans: [number, number][] = [];
  for (let i = 0; i + 2 < p.count; i += 3) {
    // Only the top face, where the text goes.
    if (Math.min(p.getZ(i), p.getZ(i + 1), p.getZ(i + 2)) < -0.05) continue;
    const xs: number[] = [];
    for (let k = 0; k < 3; k++) {
      const a = i + k;
      const b = i + ((k + 1) % 3);
      const ya = p.getY(a) - y;
      const yb = p.getY(b) - y;
      if (ya * yb < 0) xs.push(p.getX(a) + ((p.getX(b) - p.getX(a)) * ya) / (ya - yb));
    }
    if (xs.length === 2) spans.push([Math.min(xs[0]!, xs[1]!), Math.max(xs[0]!, xs[1]!)]);
  }
  spans.sort((a, b) => a[0] - b[0]);
  let best: [number, number] | null = null;
  let run: [number, number] | null = null;
  for (const [a, b] of spans) {
    if (run && a <= run[1] + 0.05) run[1] = Math.max(run[1], b);
    else run = [a, b];
    if (!best || run[1] - run[0] > best[1] - best[0]) best = [run[0], run[1]];
  }
  return best;
}

/** The printer's own plate: its STL, with the maker's print or the printer's name on it. */
function RealPlate({ stl, svg, text, w, d, scene }: { stl: string; svg: string | null; text: string; w: number; d: number; scene: SceneTheme }) {
  const [geometry, setGeometry] = useState<BufferGeometry | null>(null);
  const [print, setPrint] = useState<CanvasTexture | null>(null);
  useEffect(() => {
    let live = true;
    void loadBedStl(stl).then((g) => {
      if (live) setGeometry(g);
    });
    return () => {
      live = false;
    };
  }, [stl]);
  useEffect(() => {
    let live = true;
    void (svg ? loadBedSvgTexture(svg) : Promise.resolve(null)).then((tex) => {
      if (live) setPrint(tex);
    });
    return () => {
      live = false;
    };
  }, [svg]);
  const box = geometry?.boundingBox;
  const lip = useMemo(() => {
    if (!geometry?.boundingBox || svg) return null;
    const { min } = geometry.boundingBox;
    const depth = -(platePosition(geometry.boundingBox, w, d)[1] + min.y);
    if (depth < LIP_FOR_TEXT) return null;
    const at = min.y + depth / 2;
    const solid = solidStretch(geometry, at + 0.013);
    return solid && { x: (solid[0] + solid[1]) / 2, y: at, width: solid[1] - solid[0], depth };
  }, [geometry, svg, w, d]);
  if (!geometry || !box) return null;
  const [x, y] = platePosition(box, w, d);
  return (
    <>
      <mesh geometry={geometry} position={[x, y, -0.1]} receiveShadow>
        <meshStandardMaterial color={scene.plate.edge} roughness={0.5} metalness={0.35} envMapIntensity={0.7} polygonOffset polygonOffsetFactor={3} polygonOffsetUnits={12} />
      </mesh>
      {print && (
        <mesh position={[x + (box.min.x + box.max.x) / 2, y + (box.min.y + box.max.y) / 2, -0.03]}>
          <planeGeometry args={[box.max.x - box.min.x, box.max.y - box.min.y]} />
          <meshBasicMaterial map={print} transparent depthWrite={false} toneMapped={false} />
        </mesh>
      )}
      {lip && <LipText text={text} x={x + lip.x} y={y + lip.y} width={lip.width} depth={lip.depth} color={scene.plate.text} />}
    </>
  );
}

/** The printer's name on the lip people lift the plate by. */
function LipText({ text, x, y, width, depth, color }: { text: string; x: number; y: number; width: number; depth: number; color: string }) {
  const label = useMemo(() => labelTexture(text, color, 600), [text, color]);
  useEffect(() => () => label?.texture.dispose(), [label]);
  if (!label) return null;
  const h = Math.min(depth * 0.62, (width * 0.8) / label.aspect);
  return (
    <mesh position={[x, y, -0.03]}>
      <planeGeometry args={[label.aspect * h, h]} />
      <meshBasicMaterial map={label.texture} transparent depthWrite={false} />
    </mesh>
  );
}

/** A text label as a texture (no web font needed). */
function labelTexture(text: string, color: string, weight = 700, tag?: string): { texture: CanvasTexture; aspect: number } | null {
  if (typeof document === "undefined") return null;
  const canvas = document.createElement("canvas");
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;
  const font = `${weight} 56px ${FONT}`;
  ctx.font = font;
  const pad = tag ? 26 : 8;
  canvas.width = Math.ceil(ctx.measureText(text).width + 2 * pad);
  canvas.height = 72;
  if (tag) {
    ctx.fillStyle = tag;
    ctx.beginPath();
    ctx.roundRect(0, 0, canvas.width, canvas.height, 22);
    ctx.fill();
  }
  ctx.font = font;
  ctx.fillStyle = color;
  ctx.textBaseline = "middle";
  ctx.fillText(text, pad, 38);
  const texture = new CanvasTexture(canvas);
  texture.colorSpace = SRGBColorSpace;
  texture.anisotropy = 4;
  return { texture, aspect: canvas.width / canvas.height };
}

/** The X, Y and Z axes at the plate origin. */
function OriginAxes({ colors, length = 24 }: { colors: SceneTheme["axes"]; length?: number }) {
  const r = 0.45;
  return (
    <group>
      <mesh position={[length / 2, 0, 0.3]} rotation={[0, 0, Math.PI / 2]}>
        <cylinderGeometry args={[r, r, length, 8]} />
        <meshBasicMaterial color={colors[0]} />
      </mesh>
      <mesh position={[0, length / 2, 0.3]}>
        <cylinderGeometry args={[r, r, length, 8]} />
        <meshBasicMaterial color={colors[1]} />
      </mesh>
      <mesh position={[0, 0, length / 2]} rotation={[Math.PI / 2, 0, 0]}>
        <cylinderGeometry args={[r, r, length, 8]} />
        <meshBasicMaterial color={colors[2]} />
      </mesh>
      <mesh position={[0, 0, 0.3]}>
        <sphereGeometry args={[1.3, 16, 12]} />
        <meshBasicMaterial color="#f4f4f5" />
      </mesh>
    </group>
  );
}

/** The soft shadow the whole bed throws on the floor: one small blurred picture, no shadow map. */
function FloorShadow({ w, d, round }: { w: number; d: number; round: boolean }) {
  const texture = useMemo(() => {
    if (typeof document === "undefined") return null;
    const c = document.createElement("canvas");
    c.width = c.height = 128;
    const ctx = c.getContext("2d");
    if (!ctx) return null;
    // Drawn off the canvas: only its shadow shows. Unlike a blur filter, Safari has it.
    ctx.shadowColor = "#000000";
    ctx.shadowBlur = 16;
    ctx.shadowOffsetX = 256;
    ctx.fillStyle = "#000000";
    ctx.beginPath();
    if (round) ctx.arc(64 - 256, 64, 32, 0, Math.PI * 2);
    else ctx.rect(32 - 256, 32, 64, 64);
    ctx.fill();
    return finish(c);
  }, [round]);
  useEffect(() => () => texture?.dispose(), [texture]);
  if (!texture) return null;
  return (
    <mesh position={[w / 2, d / 2 - 4, -14]}>
      <planeGeometry args={[w * 2, d * 2]} />
      <meshBasicMaterial map={texture} transparent opacity={0.5} depthWrite={false} toneMapped={false} />
    </mesh>
  );
}

/** The printable face. The circle's texture spans its square, so the grid lands the same. */
function Face({ w, d, round }: { w: number; d: number; round: boolean }) {
  return round ? <circleGeometry args={[w / 2, 96]} /> : <planeGeometry args={[w, d]} />;
}

/** A plain rounded plate `m` mm larger than the bed all around. */
function slab(w: number, d: number, m: number, r: number, round: boolean): Shape {
  return round ? new Shape().absarc(w / 2, d / 2, w / 2 + m, 0, Math.PI * 2, false) : roundedRect(-m, -m, w + 2 * m, d + 2 * m, r);
}

export function Bed({ size: [w, d], plateName, plateNumber = 1, showVolume = true, place = "only", model = null, scene }: Props) {
  const stl = model?.stl ?? null;
  const round = model?.round ?? false;
  const about = model ? [model.maker, model.name].filter(Boolean).join(" ") : "";
  const texture = useMemo(
    () => plateTexture({ w, d, text: stl && !round ? "" : about, round, blocked: model?.blocked ?? [] }, scene.plate),
    [w, d, stl, about, round, model?.blocked, scene.plate],
  );
  const name = useMemo(() => (plateName ? (place === "open" ? labelTexture(plateName, "#ffffff", 700, scene.accent) : labelTexture(plateName, place === "closed" ? scene.muted : scene.plate.label)) : null), [plateName, place, scene.plate.label, scene.muted, scene.accent]);
  const number = useMemo(
    () => (plateNumber > 0 ? labelTexture(String(plateNumber).padStart(2, "0"), place === "closed" ? scene.muted : scene.plate.label, 800) : null),
    [plateNumber, place, scene.plate.label, scene.muted],
  );
  useEffect(() => () => name?.texture.dispose(), [name]);
  useEffect(() => () => number?.texture.dispose(), [number]);

  const hasModel = stl !== null;

  // The steel sheet: slightly larger than the printable area, rounded, with a grab tab at
  // the front and the two locating notches at the back, like a real spring-steel sheet.
  const sheet = useMemo(() => {
    if (hasModel) return null;
    const m = 3;
    const s = round ? slab(w, d, m, 7, true) : sheetOutline(-m, -m, w + 2 * m, d + 2 * m, 7);
    const g = new ExtrudeGeometry(s, { depth: 1.2, bevelEnabled: true, bevelSize: 0.6, bevelThickness: 0.6, bevelSegments: 2, curveSegments: 12 });
    g.translate(0, 0, -1.9);
    return g;
  }, [hasModel, round, w, d]);

  const tab = useMemo(() => {
    if (hasModel || round) return null;
    const g = new ExtrudeGeometry(roundedRect(w * 0.72, -14, 36, 14, 4), { depth: 1.2, bevelEnabled: false, curveSegments: 8 });
    g.translate(0, 0, -1.9);
    return g;
  }, [hasModel, round, w]);

  // The heated bed under the sheet: a thicker aluminium slab, a little larger.
  const heater = useMemo(() => {
    // Under a real plate it stays inside the outline, which is the plate's.
    const m = hasModel ? -4 : 9;
    const g = new ExtrudeGeometry(slab(w, d, m, 10, round), {
      depth: 5,
      bevelEnabled: true,
      bevelSize: 1.2,
      bevelThickness: 1.2,
      bevelSegments: 3,
      curveSegments: 12,
    });
    g.translate(0, 0, -10);
    return g;
  }, [hasModel, round, w, d]);

  useEffect(() => () => sheet?.dispose(), [sheet]);
  useEffect(() => () => tab?.dispose(), [tab]);
  useEffect(() => () => heater?.dispose(), [heater]);

  const labelH = Math.max(10, Math.max(w, d) * 0.045);
  // The tag of the open plate reads from across the room.
  // A long name shrinks to leave room for the number.
  const nameH = Math.min(place === "open" ? labelH * 1.45 : labelH, (w * 0.82) / (name?.aspect ?? 1));
  const below = useBelow();
  // From under it the plate would hide the parts: only a faint sheet of it stays, to tell where it is.
  if (below) {
    return (
      <mesh position={[w / 2, d / 2, -0.06]} raycast={() => null}>
        <Face w={w} d={d} round={round} />
        <meshBasicMaterial map={texture} side={BackSide} transparent opacity={0.22} depthWrite={false} toneMapped={false} />
      </mesh>
    );
  }
  // The plate's layers are a hair apart: each is pushed back to stay under the next.
  // Never forward: from afar they would hide the first layers and the brim. The factor works at a
  // slant, the units straight from above.
  return (
    <group>
      <FloorShadow w={w} d={d} round={round} />
      <mesh geometry={heater} receiveShadow>
        <meshStandardMaterial color={scene.plate.heater} roughness={0.35} metalness={0.7} envMapIntensity={0.8} polygonOffset polygonOffsetFactor={3} polygonOffsetUnits={12} />
      </mesh>
      {stl && <RealPlate stl={stl} svg={model?.texture ?? null} text={about} w={w} d={d} scene={scene} />}
      {sheet && (
        <mesh geometry={sheet}>
          <meshStandardMaterial color={scene.plate.edge} roughness={0.45} metalness={0.45} polygonOffset polygonOffsetFactor={3} polygonOffsetUnits={12} />
        </mesh>
      )}
      {tab && (
        <mesh geometry={tab}>
          <meshStandardMaterial color={scene.plate.tab} roughness={0.45} metalness={0.45} polygonOffset polygonOffsetFactor={3} polygonOffsetUnits={12} />
        </mesh>
      )}
      <mesh position={[w / 2, d / 2, -0.06]}>
        <Face w={w} d={d} round={round} />
        <meshStandardMaterial map={texture} roughness={0.85} metalness={0.05} envMapIntensity={0.35} polygonOffset polygonOffsetFactor={2} polygonOffsetUnits={8} />
      </mesh>
      {/* Catches only the shadows of the parts, so nothing else darkens the plate. */}
      <mesh position={[w / 2, d / 2, -0.03]} receiveShadow>
        <Face w={w} d={d} round={round} />
        <shadowMaterial transparent opacity={0.38} polygonOffset polygonOffsetFactor={1} polygonOffsetUnits={4} />
      </mesh>
      {name && (
        <mesh position={[(name.aspect * nameH) / 2 - 2, d + (place === "open" ? 12 : 4) + nameH / 2, 0]}>
          <planeGeometry args={[name.aspect * nameH, nameH]} />
          <meshBasicMaterial map={name.texture} transparent depthWrite={false} />
        </mesh>
      )}
      {number && (
        <mesh position={[w - (number.aspect * labelH) / 2 + 2, d + 3 + labelH / 2 + 1, 0]}>
          <planeGeometry args={[number.aspect * labelH, labelH]} />
          <meshBasicMaterial map={number.texture} transparent depthWrite={false} />
        </mesh>
      )}
      {showVolume && (
        <group position={round ? [w / 2, d / 2, 0] : [0, 0, 0]}>
          <OriginAxes colors={scene.axes} />
        </group>
      )}
    </group>
  );
}
