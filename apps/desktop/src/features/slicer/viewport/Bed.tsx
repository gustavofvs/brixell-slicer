import { useEffect, useMemo, useState } from "react";
import { STLLoader } from "three/examples/jsm/loaders/STLLoader.js";
import type { BedModel } from "./bedModels";
import { type BufferGeometry, CanvasTexture, ExtrudeGeometry, Shape, SRGBColorSpace } from "three";
import type { SceneTheme } from "./sceneTheme";

interface Props {
  size: [number, number];
  maxHeight: number;
  /** "Placa 1", printed at the back-left corner. */
  plateName: string;
  /** Printed at the back-right corner, "01" for the first plate. */
  plateNumber?: number;
  /** The print volume box; only the open plate shows it. */
  showVolume?: boolean;
  /** A plate that is not open: its accent labels fade. */
  dim?: boolean;
  /** The printer's real plate (model + printed texture); null draws a generic sheet. */
  model?: BedModel | null;
  /** Text printed along the front edge of the sheet. */
  plateText: string;
  scene: SceneTheme;
}

const PX_PER_MM = 4;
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

/**
 * Textured PEI sheet drawn once into a canvas: graphite base with fine
 * speckles, a grid every 10 mm (stronger every 50 mm) and a line of text
 * printed along the front edge, like a real spring-steel plate.
 * Layout follows Anycubic Slicer Next; colors are Brixell's own.
 */
function plateTexture(w: number, d: number, text: string, look: SceneTheme["plate"]): CanvasTexture | null {
  if (typeof document === "undefined") return null;
  const key = `${w}x${d}:${text}:${look.top}:${look.bottom}:${look.major}:${look.minor}:${look.text}`;
  const cached = lruGet(plateTexCache, key);
  if (cached) return cached;
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(w * PX_PER_MM);
  canvas.height = Math.round(d * PX_PER_MM);
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;
  const W = canvas.width;
  const H = canvas.height;

  const g = ctx.createLinearGradient(0, 0, W, H);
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

  // Grid. Canvas Y runs down and bed Y runs up, so rows are mirrored.
  for (let mm = 0; mm <= Math.max(w, d); mm += 10) {
    const major = mm % 50 === 0;
    ctx.strokeStyle = major ? look.major : look.minor;
    ctx.lineWidth = major ? 2 : 1;
    if (mm <= w) {
      ctx.beginPath();
      ctx.moveTo(mm * PX_PER_MM, 0);
      ctx.lineTo(mm * PX_PER_MM, H);
      ctx.stroke();
    }
    if (mm <= d) {
      ctx.beginPath();
      ctx.moveTo(0, H - mm * PX_PER_MM);
      ctx.lineTo(W, H - mm * PX_PER_MM);
      ctx.stroke();
    }
  }

  // Printed text on the front edge, with a rule on each side (the real plate texture brings its own).
  if (text) {
    const y = H - 5 * PX_PER_MM;
    ctx.font = `600 ${4.4 * PX_PER_MM}px ${FONT}`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillStyle = look.text;
    ctx.fillText(text, W / 2, y);
    const half = ctx.measureText(text).width / 2 + 4 * PX_PER_MM;
    ctx.strokeStyle = look.major;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(8 * PX_PER_MM, y);
    ctx.lineTo(W / 2 - half, y);
    ctx.moveTo(W / 2 + half, y);
    ctx.lineTo(W - 8 * PX_PER_MM, y);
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

/** The printer's own plate: its STL, and its SVG texture laid over the model's footprint. */
function RealPlate({ model, w, d, color }: { model: BedModel; w: number; d: number; color: string }) {
  const [geometry, setGeometry] = useState<BufferGeometry | null>(null);
  const [texture, setTexture] = useState<CanvasTexture | null>(null);
  useEffect(() => {
    let live = true;
    void loadBedStl(model.stl).then((g) => {
      if (live && g) setGeometry(g);
    });
    void loadBedSvgTexture(model.texture).then((tex) => {
      if (live && tex) setTexture(tex);
    });
    return () => {
      live = false;
    };
  }, [model]);
  const box = geometry?.boundingBox;
  return (
    <group position={[w / 2, d / 2, -0.1]}>
      {geometry && (
        <mesh geometry={geometry} receiveShadow>
          <meshStandardMaterial color={color} roughness={0.6} metalness={0.25} />
        </mesh>
      )}
      {box && texture && (
        <mesh position={[(box.min.x + box.max.x) / 2, (box.min.y + box.max.y) / 2, 0.07]}>
          <planeGeometry args={[box.max.x - box.min.x, box.max.y - box.min.y]} />
          <meshBasicMaterial map={texture} transparent depthWrite={false} polygonOffset polygonOffsetFactor={-3} toneMapped={false} />
        </mesh>
      )}
    </group>
  );
}

/** A text label as a texture (no web font needed). */
function labelTexture(text: string, color: string, weight = 700): { texture: CanvasTexture; aspect: number } | null {
  if (typeof document === "undefined") return null;
  const canvas = document.createElement("canvas");
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;
  const font = `${weight} 56px ${FONT}`;
  ctx.font = font;
  canvas.width = Math.ceil(ctx.measureText(text).width + 16);
  canvas.height = 72;
  ctx.font = font;
  ctx.fillStyle = color;
  ctx.textBaseline = "middle";
  ctx.fillText(text, 8, 38);
  const texture = new CanvasTexture(canvas);
  texture.colorSpace = SRGBColorSpace;
  texture.anisotropy = 4;
  return { texture, aspect: canvas.width / canvas.height };
}

/** The X (red), Y (green) and Z (blue) axes at the plate origin. */
function OriginAxes({ length = 24 }: { length?: number }) {
  const r = 0.45;
  return (
    <group>
      <mesh position={[length / 2, 0, 0.3]} rotation={[0, 0, Math.PI / 2]}>
        <cylinderGeometry args={[r, r, length, 8]} />
        <meshBasicMaterial color="#ef4444" />
      </mesh>
      <mesh position={[0, length / 2, 0.3]}>
        <cylinderGeometry args={[r, r, length, 8]} />
        <meshBasicMaterial color="#22c55e" />
      </mesh>
      <mesh position={[0, 0, length / 2]} rotation={[Math.PI / 2, 0, 0]}>
        <cylinderGeometry args={[r, r, length, 8]} />
        <meshBasicMaterial color="#3b82f6" />
      </mesh>
      <mesh position={[0, 0, 0.3]}>
        <sphereGeometry args={[1.3, 16, 12]} />
        <meshBasicMaterial color="#f4f4f5" />
      </mesh>
    </group>
  );
}

export function Bed({ size: [w, d], plateName, plateNumber = 1, showVolume = true, dim = false, model = null, plateText, scene }: Props) {
  const texture = useMemo(() => plateTexture(w, d, model ? "" : plateText, scene.plate), [w, d, model, plateText, scene.plate]);
  const name = useMemo(() => (plateName ? labelTexture(plateName, dim ? scene.muted : scene.accent) : null), [plateName, dim, scene.accent, scene.muted]);
  const number = useMemo(
    () => (plateNumber > 0 ? labelTexture(String(plateNumber).padStart(2, "0"), dim ? scene.muted : scene.accent, 800) : null),
    [plateNumber, dim, scene.accent, scene.muted],
  );
  useEffect(() => () => name?.texture.dispose(), [name]);
  useEffect(() => () => number?.texture.dispose(), [number]);

  const hasModel = model !== null;

  // The steel sheet: slightly larger than the printable area, rounded, with a grab tab at
  // the front and the two locating notches at the back, like a real spring-steel sheet.
  const sheet = useMemo(() => {
    if (hasModel) return null;
    const m = 3;
    const s = sheetOutline(-m, -m, w + 2 * m, d + 2 * m, 7);
    const g = new ExtrudeGeometry(s, { depth: 1.2, bevelEnabled: true, bevelSize: 0.6, bevelThickness: 0.6, bevelSegments: 2, curveSegments: 12 });
    g.translate(0, 0, -1.9);
    return g;
  }, [hasModel, w, d]);

  const tab = useMemo(() => {
    if (hasModel) return null;
    const g = new ExtrudeGeometry(roundedRect(w * 0.72, -14, 36, 14, 4), { depth: 1.2, bevelEnabled: false, curveSegments: 8 });
    g.translate(0, 0, -1.9);
    return g;
  }, [hasModel, w]);

  // The heated bed under the sheet: a thicker aluminium slab, a little larger.
  const heater = useMemo(() => {
    if (hasModel) return null;
    const m = 9;
    const g = new ExtrudeGeometry(roundedRect(-m, -m, w + 2 * m, d + 2 * m, 10), {
      depth: 5,
      bevelEnabled: true,
      bevelSize: 1.2,
      bevelThickness: 1.2,
      bevelSegments: 3,
      curveSegments: 12,
    });
    g.translate(0, 0, -10);
    return g;
  }, [hasModel, w, d]);

  useEffect(() => () => sheet?.dispose(), [sheet]);
  useEffect(() => () => tab?.dispose(), [tab]);
  useEffect(() => () => heater?.dispose(), [heater]);

  const labelH = 10;
  return (
    <group>
      {model ? (
        <RealPlate model={model} w={w} d={d} color={scene.plate.bottom} />
      ) : (
        heater &&
        sheet &&
        tab && (
          <>
            <mesh geometry={heater} receiveShadow>
              <meshStandardMaterial color={scene.plate.heater} roughness={0.35} metalness={0.7} envMapIntensity={0.8} />
            </mesh>
            <mesh geometry={sheet}>
              <meshStandardMaterial color={scene.plate.edge} roughness={0.45} metalness={0.45} />
            </mesh>
            <mesh geometry={tab}>
              <meshStandardMaterial color={scene.plate.tab} roughness={0.45} metalness={0.45} />
            </mesh>
          </>
        )
      )}
      <mesh position={[w / 2, d / 2, -0.06]}>
        <planeGeometry args={[w, d]} />
        <meshStandardMaterial map={texture} roughness={0.85} metalness={0.05} envMapIntensity={0.35} polygonOffset polygonOffsetFactor={-1} />
      </mesh>
      {/* Catches only the shadows of the parts, so nothing else darkens the plate. */}
      <mesh position={[w / 2, d / 2, -0.03]} receiveShadow>
        <planeGeometry args={[w, d]} />
        <shadowMaterial transparent opacity={0.38} polygonOffset polygonOffsetFactor={-2} />
      </mesh>
      {name && (
        <mesh position={[(name.aspect * labelH) / 2 - 2, d + 3 + labelH / 2 + 1, 0]}>
          <planeGeometry args={[name.aspect * labelH, labelH]} />
          <meshBasicMaterial map={name.texture} transparent depthWrite={false} />
        </mesh>
      )}
      {number && (
        <mesh position={[w - (number.aspect * labelH) / 2 + 2, d + 3 + labelH / 2 + 1, 0]}>
          <planeGeometry args={[number.aspect * labelH, labelH]} />
          <meshBasicMaterial map={number.texture} transparent depthWrite={false} />
        </mesh>
      )}
      {showVolume && <OriginAxes />}
    </group>
  );
}
