import { useFrame, type ThreeEvent } from "@react-three/fiber";
import type { LucideIcon } from "lucide-react";
import { createElement, useEffect, useMemo, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { CanvasTexture, ExtrudeGeometry, Group, Shape, SRGBColorSpace, Vector3 } from "three";
import type { SceneTheme } from "./sceneTheme";

export interface PlateButton {
  id: string;
  label: string;
  keys?: string;
  icon: LucideIcon;
  onClick: () => void;
  disabled?: boolean;
  /** The main action (slice): filled with the accent color. */
  primary?: boolean;
  /** Destructive (clear the plate): turns red on hover. */
  danger?: boolean;
}

interface Props {
  bed: [number, number];
  buttons: PlateButton[];
  scene: SceneTheme;
}

const TILE = 20;
const GAP = 30;
/** How high the tiles hover over the floor, and how much higher on hover. */
const FLOAT = 9;
const LIFT = 5;
const FONT = 'ui-sans-serif, -apple-system, "Segoe UI", sans-serif';

function roundedShape(size: number, r: number): Shape {
  const h = size / 2;
  const s = new Shape();
  s.moveTo(-h + r, -h);
  s.lineTo(h - r, -h);
  s.quadraticCurveTo(h, -h, h, -h + r);
  s.lineTo(h, h - r);
  s.quadraticCurveTo(h, h, h - r, h);
  s.lineTo(-h + r, h);
  s.quadraticCurveTo(-h, h, -h, h - r);
  s.lineTo(-h, -h + r);
  s.quadraticCurveTo(-h, -h, -h + r, -h);
  return s;
}

/** A soft round shadow, drawn once. */
function shadowTexture(): CanvasTexture | null {
  if (typeof document === "undefined") return null;
  const c = document.createElement("canvas");
  c.width = c.height = 64;
  const ctx = c.getContext("2d");
  if (!ctx) return null;
  const g = ctx.createRadialGradient(32, 32, 0, 32, 32, 32);
  g.addColorStop(0, "rgba(0,0,0,0.55)");
  g.addColorStop(1, "rgba(0,0,0,0)");
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 64, 64);
  return new CanvasTexture(c);
}

/** A lucide icon drawn into a texture (white strokes, tinted by the material). */
function useIconTexture(icon: LucideIcon): CanvasTexture | null {
  const [tex, setTex] = useState<CanvasTexture | null>(null);
  useEffect(() => {
    const img = new Image();
    let live = true;
    img.onload = () => {
      if (!live) return;
      const c = document.createElement("canvas");
      c.width = c.height = 128;
      c.getContext("2d")?.drawImage(img, 0, 0, 128, 128);
      const t = new CanvasTexture(c);
      t.colorSpace = SRGBColorSpace;
      t.anisotropy = 4;
      setTex(t);
    };
    // Drawn once outside the page to get its SVG. `react-dom/server` does it in one
    // call, but it is another 200 kB to load with the 3D view.
    const root = createRoot(document.createElement("div"));
    const read = (svg: SVGSVGElement | null) => {
      if (svg) img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(new XMLSerializer().serializeToString(svg))}`;
    };
    root.render(createElement(icon, { ref: read, size: 128, color: "#ffffff", strokeWidth: 2 }));
    return () => {
      live = false;
      // Not while the page itself is being drawn.
      queueMicrotask(() => root.unmount());
    };
  }, [icon]);
  useEffect(() => () => tex?.dispose(), [tex]);
  return tex;
}

function labelTexture(text: string): { tex: CanvasTexture; aspect: number } | null {
  if (typeof document === "undefined") return null;
  const c = document.createElement("canvas");
  const ctx = c.getContext("2d");
  if (!ctx) return null;
  const font = `600 44px ${FONT}`;
  ctx.font = font;
  c.width = Math.ceil(ctx.measureText(text).width + 48);
  c.height = 72;
  ctx.fillStyle = "rgba(15,16,20,0.88)";
  ctx.beginPath();
  ctx.roundRect(0, 0, c.width, c.height, 20);
  ctx.fill();
  ctx.font = font;
  ctx.fillStyle = "#ffffff";
  ctx.textBaseline = "middle";
  ctx.fillText(text, 24, 38);
  const tex = new CanvasTexture(c);
  tex.colorSpace = SRGBColorSpace;
  return { tex, aspect: c.width / c.height };
}

/**
 * Shortcut tiles floating beside the right edge of the plate: small beveled
 * blocks that turn to face the camera, with a soft shadow on the floor. Real
 * 3D objects, so a part in front hides them. The same actions are in the top
 * toolbar and the Cmd/Ctrl+K launcher for keyboard users.
 */
export function PlateControls({ bed: [w, d], buttons, scene }: Props) {
  const body = useMemo(
    () =>
      new ExtrudeGeometry(roundedShape(TILE - 2.4, 4.5), {
        depth: 2.4,
        bevelEnabled: true,
        bevelSize: 1.2,
        bevelThickness: 1.2,
        bevelSegments: 4,
        curveSegments: 10,
      }),
    [],
  );
  const shadow = useMemo(() => shadowTexture(), []);
  useEffect(
    () => () => {
      body.dispose();
      shadow?.dispose();
    },
    [body, shadow],
  );
  // The camera stands further back for a big bed; the tiles grow so they stay as easy to hit.
  const k = Math.max(1, Math.max(w, d) / 250);
  return (
    <group position={[w + 24 * k, d - 16 * k, 0]} scale={k}>
      {buttons.map((b, i) => (
        <Tile key={b.id} button={b} index={i} y={-i * GAP} body={body} shadow={shadow} scene={scene} />
      ))}
    </group>
  );
}

const UP = new Vector3(0, 0, 1);

function Tile({
  button: b,
  index,
  y,
  body,
  shadow,
  scene,
}: {
  button: PlateButton;
  index: number;
  y: number;
  body: ExtrudeGeometry;
  shadow: CanvasTexture | null;
  scene: SceneTheme;
}) {
  const icon = useIconTexture(b.icon);
  const [hover, setHover] = useState(false);
  const label = useMemo(
    () => (hover ? labelTexture(b.keys ? `${b.label}  (${b.keys})` : b.label) : null),
    [hover, b.label, b.keys],
  );
  useEffect(() => () => label?.tex.dispose(), [label]);
  const group = useRef<Group>(null);
  const face = useRef<Group>(null);
  const shade = useRef<{ opacity: number } | null>(null);
  const born = useRef<number | null>(null);
  const live = hover && !b.disabled;

  useFrame(({ camera, invalidate }) => {
    const g = group.current;
    const f = face.current;
    if (!g || !f) return;
    born.current ??= performance.now();
    // Pops up one after another when the plate appears.
    const t = Math.min(1, Math.max(0, (performance.now() - born.current - index * 70) / 480));
    const pop = t === 0 ? 0.001 : 1 + 2.4 * (t - 1) ** 3 + 1.4 * (t - 1) ** 2;
    const scale = pop * (live ? 1.15 : 1);
    const z = (FLOAT + (live ? LIFT : 0)) * Math.min(1, t * 1.5);
    const k = t < 1 ? 1 : 0.25;
    g.scale.setScalar(g.scale.x + (scale - g.scale.x) * k);
    g.position.z += (z - g.position.z) * k;
    // The tile turns to face the camera, so its icon always reads.
    f.up.copy(UP);
    f.lookAt(camera.position);
    if (shade.current) shade.current.opacity = 0.75 - (g.position.z / (FLOAT + LIFT)) * 0.4;
    if (t < 1 || Math.abs(scale - g.scale.x) > 0.002 || Math.abs(z - g.position.z) > 0.02) invalidate();
  });

  const fill = b.primary ? scene.accent : live ? (b.danger ? scene.danger : scene.accent) : scene.tile;
  const glow = b.primary || live;
  const opacity = b.disabled ? 0.4 : 1;
  const iconColor = glow ? "#ffffff" : scene.foreground;

  const enter = (e: ThreeEvent<PointerEvent>) => {
    e.stopPropagation();
    setHover(true);
    if (!b.disabled) document.body.style.cursor = "pointer";
  };
  const leave = () => {
    setHover(false);
    document.body.style.cursor = "";
  };
  useEffect(() => () => void (document.body.style.cursor = ""), []);

  return (
    <group position={[0, y, 0]}>
      {shadow && (
        <mesh position={[0, 0, 0.12]} raycast={() => null}>
          <planeGeometry args={[TILE * 1.3, TILE * 1.3]} />
          <meshBasicMaterial ref={shade} map={shadow} transparent opacity={0.6} depthWrite={false} />
        </mesh>
      )}
      <group ref={group} scale={0.001}>
        <group ref={face}>
          <mesh
            geometry={body}
            position={[0, 0, -2.4]}
            onPointerOver={enter}
            onPointerOut={leave}
            onPointerDown={(e) => e.stopPropagation()}
            onClick={(e) => {
              e.stopPropagation();
              if (!b.disabled) b.onClick();
            }}
          >
            <meshStandardMaterial
              color={fill}
              roughness={0.32}
              metalness={0.15}
              envMapIntensity={1.1}
              emissive={glow ? fill : "#000000"}
              emissiveIntensity={glow ? 0.35 : 0}
              transparent={b.disabled}
              opacity={opacity}
            />
          </mesh>
          {icon && (
            <mesh position={[0, 0, 1.3]} raycast={() => null}>
              <planeGeometry args={[TILE * 0.55, TILE * 0.55]} />
              <meshBasicMaterial map={icon} color={iconColor} transparent opacity={opacity} depthWrite={false} toneMapped={false} />
            </mesh>
          )}
          {hover && label && (
            <mesh position={[TILE / 2 + 4 + (label.aspect * 9) / 2, 0, 1.4]} raycast={() => null}>
              <planeGeometry args={[label.aspect * 9, 9]} />
              <meshBasicMaterial map={label.tex} transparent depthWrite={false} toneMapped={false} />
            </mesh>
          )}
        </group>
      </group>
    </group>
  );
}
