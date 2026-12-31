import { useEffect, useRef, useState } from "react";
import {
  ACESFilmicToneMapping,
  AmbientLight,
  BackSide,
  CanvasTexture,
  CatmullRomCurve3,
  Color,
  Curve,
  CylinderGeometry,
  DirectionalLight,
  DoubleSide,
  ExtrudeGeometry,
  Group,
  HemisphereLight,
  Mesh,
  MeshStandardMaterial,
  Path,
  PerspectiveCamera,
  RingGeometry,
  Scene,
  Shape,
  SRGBColorSpace,
  TorusGeometry,
  TubeGeometry,
  Vector3,
  WebGLRenderer,
} from "three";
import type { SpoolStyle } from "@/lib/spoolStyle";

export interface InteractiveSpool3DProps {
  color: [number, number, number];
  loaded: boolean;
  /** Continuous fill ratio in 0..1. */
  fillRatio: number;
  spoolStyle: SpoolStyle;
  size: number;
  /** Initial normalized pointer position (-1..1) from the hover event. */
  initialPointer?: { x: number; y: number };
}

const BASE_YAW = -0.78;
const BASE_PITCH = 0.14;

/** Real 3D helical path representing tightly wound 1.75 mm filament wire. */
class HelixCoilCurve extends Curve<Vector3> {
  private readonly radius: number;
  private readonly halfWidth: number;
  private readonly turns: number;
  private readonly phase: number;

  constructor(radius: number, halfWidth: number, turns: number, phase = 0) {
    super();
    this.radius = radius;
    this.halfWidth = halfWidth;
    this.turns = turns;
    this.phase = phase;
  }

  override getPoint(t: number, target = new Vector3()): Vector3 {
    const x = -this.halfWidth + t * this.halfWidth * 2;
    const angle = t * Math.PI * 2 * this.turns + this.phase;
    // Tiny natural winding variation so adjacent strands look physically wound.
    const wobble = Math.sin(angle * 0.37 + this.phase) * 0.0014;
    const r = this.radius + wobble;
    return target.set(x, Math.sin(angle) * r, Math.cos(angle) * r);
  }
}

/**
 * Paired color + alpha maps for the matte light-gray micro-perforated flange.
 * Using a real alphaMap with alphaTest punches genuine see-through ventilation
 * holes so the 3D colored filament wires peek right through as you rotate.
 */
function createPerforatedFlangeMaps(): { map: CanvasTexture; alphaMap: CanvasTexture } {
  const size = 512;
  const c = size / 2;

  const colorCanvas = document.createElement("canvas");
  colorCanvas.width = size;
  colorCanvas.height = size;
  const cctx = colorCanvas.getContext("2d");

  const alphaCanvas = document.createElement("canvas");
  alphaCanvas.width = size;
  alphaCanvas.height = size;
  const actx = alphaCanvas.getContext("2d");

  if (cctx && actx) {
    cctx.fillStyle = "#d8dce1";
    cctx.fillRect(0, 0, size, size);

    // Subtle molded inner collar ring
    const grad = cctx.createRadialGradient(c, c, size * 0.16, c, c, size * 0.28);
    grad.addColorStop(0, "#cfd4da");
    grad.addColorStop(1, "#dce0e5");
    cctx.fillStyle = grad;
    cctx.beginPath();
    cctx.arc(c, c, size * 0.28, 0, Math.PI * 2);
    cctx.fill();

    // Start fully opaque, then punch transparent circles for micro-perforation holes.
    actx.fillStyle = "#ffffff";
    actx.fillRect(0, 0, size, size);
    actx.fillStyle = "#000000";

    const step = 15;
    for (let y = step; y < size; y += step) {
      for (let x = step; x < size; x += step) {
        const dist = Math.hypot(x - c, y - c);
        if (dist > size * 0.275 && dist < size * 0.458) {
          actx.beginPath();
          actx.arc(x, y, 3.1, 0, Math.PI * 2);
          actx.fill();
          // Subtle inner bevel ring around each dot in color map
          cctx.strokeStyle = "#bcc2ca";
          cctx.lineWidth = 1.2;
          cctx.beginPath();
          cctx.arc(x, y, 3.6, 0, Math.PI * 2);
          cctx.stroke();
        }
      }
    }

    // Outer tie-off / screw holes
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2;
      const hx = c + Math.cos(a) * size * 0.474;
      const hy = c + Math.sin(a) * size * 0.474;
      actx.beginPath();
      actx.arc(hx, hy, 6.2, 0, Math.PI * 2);
      actx.fill();
      cctx.strokeStyle = "#b4bac3";
      cctx.lineWidth = 1.6;
      cctx.beginPath();
      cctx.arc(hx, hy, 6.8, 0, Math.PI * 2);
      cctx.stroke();
    }
  }

  const map = new CanvasTexture(colorCanvas);
  map.colorSpace = SRGBColorSpace;
  map.needsUpdate = true;

  const alphaMap = new CanvasTexture(alphaCanvas);
  alphaMap.needsUpdate = true;

  return { map, alphaMap };
}

/** Builds a classic matte dark-charcoal flange with center bore + 6 oval windows. */
function createClassicFlangeGeometry(outerR: number, boreR: number, thickness: number): ExtrudeGeometry {
  const shape = new Shape();
  shape.absarc(0, 0, outerR, 0, Math.PI * 2, false);

  const bore = new Path();
  bore.absarc(0, 0, boreR, 0, Math.PI * 2, true);
  shape.holes.push(bore);

  const windowCount = 6;
  const rInner = boreR + 0.14;
  const rOuter = outerR - 0.11;
  const halfW = 0.088;

  for (let i = 0; i < windowCount; i++) {
    const angle = (i / windowCount) * Math.PI * 2 + Math.PI / 6;
    const cos = Math.cos(angle);
    const sin = Math.sin(angle);
    const rot = (x: number, y: number): [number, number] => [x * cos - y * sin, x * sin + y * cos];

    const slot = new Path();
    const steps = 10;
    for (let s = 0; s <= steps; s++) {
      const a = Math.PI * 0.5 + (s / steps) * Math.PI;
      const [px, py] = rot(rInner + halfW + Math.cos(a) * halfW, Math.sin(a) * halfW);
      if (s === 0) slot.moveTo(px, py);
      else slot.lineTo(px, py);
    }
    for (let s = 0; s <= steps; s++) {
      const a = -Math.PI * 0.5 + (s / steps) * Math.PI;
      const [px, py] = rot(rOuter - halfW + Math.cos(a) * halfW, Math.sin(a) * halfW);
      slot.lineTo(px, py);
    }
    slot.closePath();
    shape.holes.push(slot);
  }

  const geo = new ExtrudeGeometry(shape, {
    depth: thickness,
    bevelEnabled: true,
    bevelThickness: 0.015,
    bevelSize: 0.012,
    bevelSegments: 2,
    curveSegments: 40,
  });
  geo.center();
  geo.rotateY(Math.PI / 2);
  return geo;
}

/**
 * Real interactive WebGL 3D filament spool featuring literal 3D wound helical
 * filament strands, nested under-layer wraps, concentric side-edge rings, and
 * a tucked filament tail. Mounted strictly while Shift + hovering so idle
 * pages spend zero GPU/CPU.
 */
export default function InteractiveSpool3D({
  color,
  loaded,
  fillRatio,
  spoolStyle,
  size,
  initialPointer,
}: InteractiveSpool3DProps) {
  const mountRef = useRef<HTMLDivElement | null>(null);
  const [fallback, setFallback] = useState(false);

  const colorRef = useRef(color);
  const targetRef = useRef({ yaw: BASE_YAW, pitch: BASE_PITCH });
  const dragOffsetRef = useRef({ yaw: 0, pitch: 0 });
  const dragStateRef = useRef<{ active: boolean; lastX: number; lastY: number }>({
    active: false,
    lastX: 0,
    lastY: 0,
  });
  const strandMatsRef = useRef<MeshStandardMaterial[]>([]);
  /** Draws again until the spool stops turning. */
  const wakeRef = useRef(() => {});

  useEffect(() => {
    colorRef.current = color;
    const [r, g, b] = color;
    for (const m of strandMatsRef.current) {
      m.color.setRGB(r / 255, g / 255, b / 255);
    }
    wakeRef.current();
  }, [color]);

  useEffect(() => {
    if (!initialPointer) return;
    targetRef.current = {
      yaw: BASE_YAW + initialPointer.x * Math.PI * 0.65,
      pitch: BASE_PITCH - initialPointer.y * 0.55,
    };
    wakeRef.current();
  }, [initialPointer]);

  useEffect(() => {
    const container = mountRef.current;
    if (!container) return;

    let renderer: WebGLRenderer;
    try {
      renderer = new WebGLRenderer({
        alpha: true,
        antialias: true,
        powerPreference: "low-power",
      });
    } catch {
      const id = requestAnimationFrame(() => setFallback(true));
      return () => cancelAnimationFrame(id);
    }

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    renderer.setPixelRatio(dpr);
    renderer.setSize(size, size);
    renderer.outputColorSpace = SRGBColorSpace;
    renderer.toneMapping = ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.08;
    renderer.domElement.style.display = "block";
    renderer.domElement.style.width = "100%";
    renderer.domElement.style.height = "100%";
    container.appendChild(renderer.domElement);

    const scene = new Scene();
    const camera = new PerspectiveCamera(32, 1, 0.1, 20);
    camera.position.set(0, 0.08, 3.6);
    camera.lookAt(0, 0, 0);

    // Studio 3-point lighting tuned to catch specular highlights on every 3D wire strand
    const ambient = new AmbientLight(0xffffff, 0.72);
    const hemi = new HemisphereLight(0xf8fafc, 0x1e293b, 0.58);
    const key = new DirectionalLight(0xffffff, 1.55);
    key.position.set(3.2, 4.4, 4.0);
    const rim = new DirectionalLight(0xe0f2fe, 0.85);
    rim.position.set(-3.2, -1.8, -2.5);
    const fillLight = new DirectionalLight(0xffffff, 0.45);
    fillLight.position.set(-2.5, 2.2, 3.0);
    scene.add(ambient, hemi, key, rim, fillLight);

    const spoolGroup = new Group();
    spoolGroup.rotation.y = BASE_YAW + dragOffsetRef.current.yaw;
    spoolGroup.rotation.x = BASE_PITCH + dragOffsetRef.current.pitch;
    scene.add(spoolGroup);

    const disposables: { dispose: () => void }[] = [];
    const outerR = 1.0;
    const boreR = 0.34;
    const hubR = 0.38;
    const halfWidth = 0.37;
    const flangeThick = 0.064;
    const hubLen = halfWidth * 2 - flangeThick * 0.4;

    // Flanges (unified upright side-front orientation for both styles)
    if (spoolStyle === "classic") {
      const flangeGeo = createClassicFlangeGeometry(outerR, boreR, flangeThick);
      const flangeMat = new MeshStandardMaterial({
        color: 0x2b2d31,
        roughness: 0.5,
        metalness: 0.14,
      });
      disposables.push(flangeGeo, flangeMat);

      const leftFlange = new Mesh(flangeGeo, flangeMat);
      leftFlange.position.x = -halfWidth;
      const rightFlange = new Mesh(flangeGeo, flangeMat);
      rightFlange.position.x = halfWidth;
      spoolGroup.add(leftFlange, rightFlange);
    } else {
      const { map, alphaMap } = createPerforatedFlangeMaps();
      const faceMat = new MeshStandardMaterial({
        color: 0xedf0f4,
        map,
        alphaMap,
        alphaTest: 0.45,
        roughness: 0.56,
        metalness: 0.04,
        side: DoubleSide,
      });
      const rimMat = new MeshStandardMaterial({
        color: 0xd8dce1,
        roughness: 0.55,
        metalness: 0.05,
        side: DoubleSide,
      });
      const faceGeo = new RingGeometry(boreR, outerR, 64);
      faceGeo.rotateY(Math.PI / 2);
      const outerRimGeo = new CylinderGeometry(outerR, outerR, flangeThick, 64, 1, true);
      outerRimGeo.rotateZ(Math.PI / 2);
      const innerRimGeo = new CylinderGeometry(boreR, boreR, flangeThick, 48, 1, true);
      innerRimGeo.rotateZ(Math.PI / 2);
      disposables.push(map, alphaMap, faceMat, rimMat, faceGeo, outerRimGeo, innerRimGeo);

      for (const sideX of [-halfWidth, halfWidth]) {
        const g = new Group();
        g.position.x = sideX;
        const innerFace = new Mesh(faceGeo, faceMat);
        innerFace.position.x = -flangeThick / 2;
        const outerFace = new Mesh(faceGeo, faceMat);
        outerFace.position.x = flangeThick / 2;
        const outerRim = new Mesh(outerRimGeo, rimMat);
        const innerRim = new Mesh(innerRimGeo, rimMat);
        g.add(innerFace, outerFace, outerRim, innerRim);
        spoolGroup.add(g);
      }
    }

    // Hollow central hub cylinder connecting both flanges
    const hubGeo = new CylinderGeometry(hubR, hubR, hubLen, 40, 1, true);
    hubGeo.rotateZ(Math.PI / 2);
    const hubMat = new MeshStandardMaterial({
      color: spoolStyle === "classic" ? 0x232528 : 0xd2d6dc,
      roughness: 0.55,
      metalness: 0.1,
      side: DoubleSide,
    });
    disposables.push(hubGeo, hubMat);
    spoolGroup.add(new Mesh(hubGeo, hubMat));

    // Inner bore sleeve wall
    const boreGeo = new CylinderGeometry(boreR, boreR, halfWidth * 2 + flangeThick, 40, 1, true);
    boreGeo.rotateZ(Math.PI / 2);
    const boreMat = new MeshStandardMaterial({
      color: spoolStyle === "classic" ? 0x1a1c1f : 0xc6cbd2,
      roughness: 0.65,
      metalness: 0.08,
      side: BackSide,
    });
    disposables.push(boreGeo, boreMat);
    spoolGroup.add(new Mesh(boreGeo, boreMat));

    // Real literal 3D wound 1.75 mm filament strands
    const activeMats: MeshStandardMaterial[] = [];
    if (loaded && fillRatio > 0.005) {
      const clamped = Math.max(0.02, Math.min(1, fillRatio));
      const wireR = 0.0155;
      const rMax = 0.91;
      const coilHalfW = halfWidth - flangeThick * 0.52 - wireR * 0.8;
      const rCoil = hubR + wireR * 1.4 + (rMax - hubR - wireR * 1.4) * Math.sqrt(clamped);

      const [r, g, b] = colorRef.current;
      const outerMat = new MeshStandardMaterial({
        color: new Color(r / 255, g / 255, b / 255),
        roughness: 0.28,
        metalness: 0.05,
      });
      const deepMat = new MeshStandardMaterial({
        color: new Color((r / 255) * 0.72, (g / 255) * 0.72, (b / 255) * 0.72),
        roughness: 0.44,
        metalness: 0.04,
      });
      activeMats.push(outerMat);
      disposables.push(outerMat, deepMat);

      // Core backing cylinder slightly inside the wire wraps so zero hollow gaps show through
      const coreR = Math.max(hubR + 0.005, rCoil - wireR * 2.4);
      const coreGeo = new CylinderGeometry(coreR, coreR, coilHalfW * 2, 48, 1, false);
      coreGeo.rotateZ(Math.PI / 2);
      disposables.push(coreGeo);
      spoolGroup.add(new Mesh(coreGeo, deepMat));

      // Outer real 3D wound helical filament wire (21 tight wraps across the spool)
      const outerTurns = 21;
      const outerCurve = new HelixCoilCurve(rCoil - wireR, coilHalfW, outerTurns, 0);
      const outerHelixGeo = new TubeGeometry(outerCurve, outerTurns * 20, wireR, 8, false);
      disposables.push(outerHelixGeo);
      spoolGroup.add(new Mesh(outerHelixGeo, outerMat));

      // Nested second wire layer underneath for real depth between strands
      if (rCoil - hubR > wireR * 3.0) {
        const innerTurns = 20;
        const innerCurve = new HelixCoilCurve(rCoil - wireR * 2.55, coilHalfW, innerTurns, Math.PI);
        const innerHelixGeo = new TubeGeometry(innerCurve, innerTurns * 16, wireR * 0.96, 6, false);
        disposables.push(innerHelixGeo);
        spoolGroup.add(new Mesh(innerHelixGeo, deepMat));
      }

      // Concentric side-layer wire rings visible through the flange holes / oval windows
      const ringStep = wireR * 2.1;
      for (let rr = hubR + wireR * 1.4; rr <= rCoil - wireR * 2.2; rr += ringStep) {
        const ringGeo = new TorusGeometry(rr, wireR * 0.92, 6, 42);
        ringGeo.rotateY(Math.PI / 2);
        disposables.push(ringGeo);
        const leftRing = new Mesh(ringGeo, outerMat);
        leftRing.position.x = -coilHalfW + wireR * 0.4;
        const rightRing = new Mesh(ringGeo, outerMat);
        rightRing.position.x = coilHalfW - wireR * 0.4;
        spoolGroup.add(leftRing, rightRing);
      }

      // Realistic tucked filament tail rising from the coil into a flange tie-off hole
      const tailStart = new Vector3(coilHalfW - wireR * 1.5, rCoil - wireR * 0.6, 0.02);
      const tailMid = new Vector3(halfWidth - flangeThick * 0.1, Math.min(outerR - 0.05, rCoil + 0.07), 0.06);
      const tailEnd = new Vector3(halfWidth + flangeThick * 0.55, Math.min(outerR - 0.04, 0.95), 0.0);
      const tailCurve = new CatmullRomCurve3([tailStart, tailMid, tailEnd]);
      const tailGeo = new TubeGeometry(tailCurve, 18, wireR * 0.95, 8, false);
      disposables.push(tailGeo);
      spoolGroup.add(new Mesh(tailGeo, outerMat));
    }
    strandMatsRef.current = activeMats;

    let rafId = 0;
    let lastTime = 0;

    const renderLoop = (now: number) => {
      const dt = Math.min(0.05, Math.max(0.001, (now - lastTime) / 1000));
      lastTime = now;
      const damp = 1 - Math.exp(-12 * dt);

      const desiredYaw = targetRef.current.yaw + dragOffsetRef.current.yaw;
      const desiredPitch = Math.max(-1.1, Math.min(1.1, targetRef.current.pitch + dragOffsetRef.current.pitch));
      spoolGroup.rotation.y += (desiredYaw - spoolGroup.rotation.y) * damp;
      spoolGroup.rotation.x += (desiredPitch - spoolGroup.rotation.x) * damp;

      renderer.render(scene, camera);
      const turning = Math.abs(desiredYaw - spoolGroup.rotation.y) + Math.abs(desiredPitch - spoolGroup.rotation.x) > 0.0005;
      rafId = turning ? requestAnimationFrame(renderLoop) : 0;
    };
    const wake = () => {
      if (rafId) return;
      lastTime = performance.now();
      rafId = requestAnimationFrame(renderLoop);
    };
    wakeRef.current = wake;
    wake();

    const onPointerDown = (e: PointerEvent) => {
      dragStateRef.current = { active: true, lastX: e.clientX, lastY: e.clientY };
      container.setPointerCapture?.(e.pointerId);
    };
    const onPointerMove = (e: PointerEvent) => {
      if (dragStateRef.current.active) {
        const dx = e.clientX - dragStateRef.current.lastX;
        const dy = e.clientY - dragStateRef.current.lastY;
        dragStateRef.current.lastX = e.clientX;
        dragStateRef.current.lastY = e.clientY;
        dragOffsetRef.current.yaw += dx * 0.018;
        dragOffsetRef.current.pitch = Math.max(-1.0, Math.min(1.0, dragOffsetRef.current.pitch + dy * 0.014));
        wake();
        return;
      }
      const rect = container.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return;
      const nx = ((e.clientX - rect.left) / rect.width) * 2 - 1;
      const ny = ((e.clientY - rect.top) / rect.height) * 2 - 1;
      targetRef.current = {
        yaw: BASE_YAW + nx * Math.PI * 0.85,
        pitch: BASE_PITCH + ny * 0.65,
      };
      wake();
    };
    const onPointerUp = (e: PointerEvent) => {
      dragStateRef.current.active = false;
      container.releasePointerCapture?.(e.pointerId);
    };

    container.addEventListener("pointerdown", onPointerDown);
    container.addEventListener("pointermove", onPointerMove);
    container.addEventListener("pointerup", onPointerUp);
    container.addEventListener("pointercancel", onPointerUp);

    return () => {
      cancelAnimationFrame(rafId);
      wakeRef.current = () => {};
      container.removeEventListener("pointerdown", onPointerDown);
      container.removeEventListener("pointermove", onPointerMove);
      container.removeEventListener("pointerup", onPointerUp);
      container.removeEventListener("pointercancel", onPointerUp);
      strandMatsRef.current = [];
      for (const item of disposables) item.dispose();
      renderer.renderLists.dispose();
      renderer.forceContextLoss();
      renderer.dispose();
      if (renderer.domElement.parentNode === container) {
        container.removeChild(renderer.domElement);
      }
    };
  }, [loaded, fillRatio, spoolStyle, size]);

  if (fallback) {
    return (
      <div
        data-interactive-3d="fallback"
        style={{ width: size, height: size }}
        className="flex items-center justify-center rounded-full border border-border text-2xs text-muted-foreground"
      >
        3D
      </div>
    );
  }

  return <div ref={mountRef} style={{ width: size, height: size }} className="h-full w-full touch-none" />;
}
