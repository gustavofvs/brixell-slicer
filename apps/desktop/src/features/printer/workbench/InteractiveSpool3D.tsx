import { useEffect, useRef, useState } from "react";
import * as THREE from "three";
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

/** Procedural 1.75 mm wound strand groove bump texture. */
function createStrandBumpTexture(): THREE.CanvasTexture {
  const canvas = document.createElement("canvas");
  canvas.width = 64;
  canvas.height = 512;
  const ctx = canvas.getContext("2d");
  if (ctx) {
    const strands = 26;
    const band = canvas.height / strands;
    for (let y = 0; y < canvas.height; y++) {
      const local = (y % band) / band;
      const groove = Math.sin(local * Math.PI);
      const val = Math.round(70 + Math.pow(groove, 0.72) * 185);
      ctx.fillStyle = `rgb(${val},${val},${val})`;
      ctx.fillRect(0, y, canvas.width, 1);
    }
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.needsUpdate = true;
  return tex;
}

/** Procedural matte light-gray micro-perforated flange texture (radial rings). */
function createPerforatedFlangeTexture(): THREE.CanvasTexture {
  const size = 512;
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d");
  if (ctx) {
    const c = size / 2;
    ctx.fillStyle = "#d6dade";
    ctx.fillRect(0, 0, size, size);

    // Subtle concentric molded ring relief
    const innerRing = ctx.createRadialGradient(c, c, size * 0.16, c, c, size * 0.28);
    innerRing.addColorStop(0, "#cfd4d9");
    innerRing.addColorStop(1, "#dadfe3");
    ctx.fillStyle = innerRing;
    ctx.beginPath();
    ctx.arc(c, c, size * 0.29, 0, Math.PI * 2);
    ctx.fill();

    // Micro-perforation ventilation dot matrix
    ctx.fillStyle = "#7c838c";
    const step = 15;
    for (let y = step; y < size; y += step) {
      for (let x = step; x < size; x += step) {
        const dx = x - c;
        const dy = y - c;
        const dist = Math.hypot(dx, dy);
        if (dist > size * 0.275 && dist < size * 0.465) {
          ctx.beginPath();
          ctx.arc(x, y, 2.7, 0, Math.PI * 2);
          ctx.fill();
        }
      }
    }

    // Outer screw/tie-off holes
    ctx.fillStyle = "#626973";
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2;
      ctx.beginPath();
      ctx.arc(c + Math.cos(a) * size * 0.478, c + Math.sin(a) * size * 0.478, 5, 0, Math.PI * 2);
      ctx.fill();
    }
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

/** Builds a classic dark-charcoal flange shape with center bore + 6 oval windows. */
function createClassicFlangeGeometry(outerR: number, boreR: number, thickness: number): THREE.ExtrudeGeometry {
  const shape = new THREE.Shape();
  shape.absarc(0, 0, outerR, 0, Math.PI * 2, false);

  const bore = new THREE.Path();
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

    const slot = new THREE.Path();
    const steps = 10;
    // Inner semicircular cap
    for (let s = 0; s <= steps; s++) {
      const a = Math.PI * 0.5 + (s / steps) * Math.PI;
      const [px, py] = rot(rInner + halfW + Math.cos(a) * halfW, Math.sin(a) * halfW);
      if (s === 0) slot.moveTo(px, py);
      else slot.lineTo(px, py);
    }
    // Outer semicircular cap
    for (let s = 0; s <= steps; s++) {
      const a = -Math.PI * 0.5 + (s / steps) * Math.PI;
      const [px, py] = rot(rOuter - halfW + Math.cos(a) * halfW, Math.sin(a) * halfW);
      slot.lineTo(px, py);
    }
    slot.closePath();
    shape.holes.push(slot);
  }

  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: thickness,
    bevelEnabled: true,
    bevelThickness: 0.015,
    bevelSize: 0.012,
    bevelSegments: 2,
    curveSegments: 40,
  });
  geo.center();
  // Orient flange normal along X axis so spool sits standing upright like product photos.
  geo.rotateY(Math.PI / 2);
  return geo;
}

/** Builds a solid circular ring flange for the light-gray perforated spool. */
function createRingFlangeGeometry(outerR: number, boreR: number, thickness: number): THREE.ExtrudeGeometry {
  const shape = new THREE.Shape();
  shape.absarc(0, 0, outerR, 0, Math.PI * 2, false);
  const bore = new THREE.Path();
  bore.absarc(0, 0, boreR, 0, Math.PI * 2, true);
  shape.holes.push(bore);

  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: thickness,
    bevelEnabled: true,
    bevelThickness: 0.012,
    bevelSize: 0.01,
    bevelSegments: 2,
    curveSegments: 48,
  });
  geo.center();

  // Map planar UVs from [-outerR..outerR] to [0..1] so circular dot pattern aligns cleanly.
  const pos = geo.attributes.position as THREE.BufferAttribute;
  const uv = geo.attributes.uv as THREE.BufferAttribute;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    uv.setXY(i, (x / (outerR * 2)) + 0.5, (y / (outerR * 2)) + 0.5);
  }
  uv.needsUpdate = true;

  geo.rotateY(Math.PI / 2);
  return geo;
}

/**
 * Real interactive WebGL 3D filament spool mounted strictly while the user holds
 * Shift and hovers over a spool. Disposed completely on unmount so idle pages
 * spend zero GPU/CPU.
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
  const targetRef = useRef({
    yaw: spoolStyle === "classic" ? -0.55 : -0.78,
    pitch: 0.14,
  });
  const dragOffsetRef = useRef({ yaw: 0, pitch: 0 });
  const dragStateRef = useRef<{ active: boolean; lastX: number; lastY: number }>({
    active: false,
    lastX: 0,
    lastY: 0,
  });
  const matRef = useRef<THREE.MeshStandardMaterial | null>(null);

  // Sync live color updates without tearing down WebGL.
  useEffect(() => {
    colorRef.current = color;
    if (matRef.current) {
      matRef.current.color.setRGB(color[0] / 255, color[1] / 255, color[2] / 255);
    }
  }, [color]);

  // Apply initial hover pointer direction smoothly.
  useEffect(() => {
    if (!initialPointer) return;
    const baseYaw = spoolStyle === "classic" ? -0.55 : -0.78;
    targetRef.current = {
      yaw: baseYaw + initialPointer.x * Math.PI * 0.65,
      pitch: 0.12 - initialPointer.y * 0.55,
    };
  }, [initialPointer, spoolStyle]);

  useEffect(() => {
    const container = mountRef.current;
    if (!container) return;

    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({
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
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.08;
    renderer.domElement.style.display = "block";
    renderer.domElement.style.width = "100%";
    renderer.domElement.style.height = "100%";
    container.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(32, 1, 0.1, 20);
    camera.position.set(0, 0.08, 3.6);
    camera.lookAt(0, 0, 0);

    // Studio 3-point lighting
    const ambient = new THREE.AmbientLight(0xffffff, 0.9);
    const hemi = new THREE.HemisphereLight(0xf8fafc, 0x334155, 0.65);
    const key = new THREE.DirectionalLight(0xffffff, 1.35);
    key.position.set(3.2, 4.0, 4.2);
    const rim = new THREE.DirectionalLight(0xdbeafe, 0.72);
    rim.position.set(-3.0, -2.0, -2.4);
    scene.add(ambient, hemi, key, rim);

    const spoolGroup = new THREE.Group();
    const baseYaw = spoolStyle === "classic" ? -0.55 : -0.78;
    spoolGroup.rotation.y = baseYaw + dragOffsetRef.current.yaw;
    spoolGroup.rotation.x = 0.14 + dragOffsetRef.current.pitch;
    scene.add(spoolGroup);

    const disposables: { dispose: () => void }[] = [];
    const outerR = 1.0;
    const boreR = 0.34;
    const hubR = 0.38;
    const halfWidth = 0.37;
    const flangeThick = 0.068;

    // Flanges
    const flangeGeo =
      spoolStyle === "classic"
        ? createClassicFlangeGeometry(outerR, boreR, flangeThick)
        : createRingFlangeGeometry(outerR, boreR, flangeThick);
    disposables.push(flangeGeo);

    let flangeMat: THREE.MeshStandardMaterial;
    if (spoolStyle === "classic") {
      flangeMat = new THREE.MeshStandardMaterial({
        color: 0x2b2d31,
        roughness: 0.52,
        metalness: 0.14,
      });
    } else {
      const perfTex = createPerforatedFlangeTexture();
      disposables.push(perfTex);
      flangeMat = new THREE.MeshStandardMaterial({
        color: 0xe6e9ed,
        map: perfTex,
        roughness: 0.56,
        metalness: 0.05,
      });
    }
    disposables.push(flangeMat);

    const leftFlange = new THREE.Mesh(flangeGeo, flangeMat);
    leftFlange.position.x = -halfWidth;
    const rightFlange = new THREE.Mesh(flangeGeo, flangeMat);
    rightFlange.position.x = halfWidth;
    spoolGroup.add(leftFlange, rightFlange);

    // Hollow central hub cylinder connecting both flanges
    const hubLen = halfWidth * 2 - flangeThick * 0.4;
    const hubGeo = new THREE.CylinderGeometry(hubR, hubR, hubLen, 40, 1, true);
    hubGeo.rotateZ(Math.PI / 2);
    const hubMat = new THREE.MeshStandardMaterial({
      color: spoolStyle === "classic" ? 0x232528 : 0xd2d6dc,
      roughness: 0.55,
      metalness: 0.1,
      side: THREE.DoubleSide,
    });
    disposables.push(hubGeo, hubMat);
    spoolGroup.add(new THREE.Mesh(hubGeo, hubMat));

    // Inner bore sleeve wall
    const boreGeo = new THREE.CylinderGeometry(boreR, boreR, halfWidth * 2 + flangeThick, 40, 1, true);
    boreGeo.rotateZ(Math.PI / 2);
    const boreMat = new THREE.MeshStandardMaterial({
      color: spoolStyle === "classic" ? 0x1a1c1f : 0xc6cbd2,
      roughness: 0.65,
      metalness: 0.08,
      side: THREE.BackSide,
    });
    disposables.push(boreGeo, boreMat);
    spoolGroup.add(new THREE.Mesh(boreGeo, boreMat));

    // Wound 1.75 mm filament coil scaled continuously by fillRatio
    if (loaded && fillRatio > 0.005) {
      const clamped = Math.max(0.02, Math.min(1, fillRatio));
      const rMax = 0.92;
      const rCoil = hubR + 0.015 + (rMax - hubR - 0.015) * Math.sqrt(clamped);
      const coilGeo = new THREE.CylinderGeometry(rCoil, rCoil, hubLen - 0.015, 64, 1, false);
      coilGeo.rotateZ(Math.PI / 2);
      const strandBump = createStrandBumpTexture();
      const [r, g, b] = colorRef.current;
      const coilMat = new THREE.MeshStandardMaterial({
        color: new THREE.Color(r / 255, g / 255, b / 255),
        roughness: 0.34,
        metalness: 0.06,
        bumpMap: strandBump,
        bumpScale: 0.026,
      });
      matRef.current = coilMat;
      disposables.push(coilGeo, strandBump, coilMat);
      spoolGroup.add(new THREE.Mesh(coilGeo, coilMat));
    }

    let rafId = 0;
    let lastTime = performance.now();

    const renderLoop = (now: number) => {
      const dt = Math.min(0.05, Math.max(0.001, (now - lastTime) / 1000));
      lastTime = now;
      const damp = 1 - Math.exp(-12 * dt);

      const desiredYaw = targetRef.current.yaw + dragOffsetRef.current.yaw;
      const desiredPitch = Math.max(-1.1, Math.min(1.1, targetRef.current.pitch + dragOffsetRef.current.pitch));
      spoolGroup.rotation.y += (desiredYaw - spoolGroup.rotation.y) * damp;
      spoolGroup.rotation.x += (desiredPitch - spoolGroup.rotation.x) * damp;

      renderer.render(scene, camera);
      rafId = requestAnimationFrame(renderLoop);
    };
    rafId = requestAnimationFrame(renderLoop);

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
        return;
      }
      const rect = container.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return;
      const nx = ((e.clientX - rect.left) / rect.width) * 2 - 1;
      const ny = ((e.clientY - rect.top) / rect.height) * 2 - 1;
      targetRef.current = {
        yaw: baseYaw + nx * Math.PI * 0.85,
        pitch: 0.12 + ny * 0.65,
      };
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
      container.removeEventListener("pointerdown", onPointerDown);
      container.removeEventListener("pointermove", onPointerMove);
      container.removeEventListener("pointerup", onPointerUp);
      container.removeEventListener("pointercancel", onPointerUp);
      matRef.current = null;
      for (const item of disposables) item.dispose();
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
