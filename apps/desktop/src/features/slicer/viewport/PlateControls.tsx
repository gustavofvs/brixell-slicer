import { useFrame, type ThreeEvent } from "@react-three/fiber";
import type { LucideIcon } from "lucide-react";
import { createElement, useEffect, useMemo, useRef, useState } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { CanvasTexture, Color, Group, Shape, ShapeGeometry, SRGBColorSpace } from "three";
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

const TILE = 22;
const GAP = 30;
const FONT = 'ui-sans-serif, -apple-system, "Segoe UI", sans-serif';

function rounded(size: number, r: number): ShapeGeometry {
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
  return new ShapeGeometry(s, 8);
}

/** A lucide icon drawn into a texture (white strokes, tinted by the material). */
function useIconTexture(icon: LucideIcon): CanvasTexture | null {
  const [tex, setTex] = useState<CanvasTexture | null>(null);
  useEffect(() => {
    const svg = renderToStaticMarkup(createElement(icon, { size: 128, color: "#ffffff", strokeWidth: 2 }));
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
    img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
    return () => {
      live = false;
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
 * Shortcut tiles lying on the floor beside the right edge of the plate, as
 * Orca and Anycubic Slicer Next draw their plate icons. Real 3D objects, so a
 * part in front of them hides them instead of being covered.
 */
export function PlateControls({ bed: [w, d], buttons, scene }: Props) {
  const tile = useMemo(() => rounded(TILE, 5), []);
  const rim = useMemo(() => rounded(TILE + 2.4, 6), []);
  useEffect(
    () => () => {
      tile.dispose();
      rim.dispose();
    },
    [tile, rim],
  );
  return (
    <group position={[w + 22, d - 14, 0.2]}>
      {buttons.map((b, i) => (
        <Tile key={b.id} button={b} index={i} y={-i * GAP} tile={tile} rim={rim} scene={scene} />
      ))}
    </group>
  );
}

function Tile({
  button: b,
  index,
  y,
  tile,
  rim,
  scene,
}: {
  button: PlateButton;
  index: number;
  y: number;
  tile: ShapeGeometry;
  rim: ShapeGeometry;
  scene: SceneTheme;
}) {
  const icon = useIconTexture(b.icon);
  const label = useMemo(() => labelTexture(b.keys ? `${b.label}  (${b.keys})` : b.label), [b.label, b.keys]);
  useEffect(() => () => label?.tex.dispose(), [label]);
  const [hover, setHover] = useState(false);
  const group = useRef<Group>(null);
  const born = useRef<number | null>(null);

  // Pops up one after another when the plate appears, then grows a little on hover.
  useFrame(({ invalidate }) => {
    const g = group.current;
    if (!g) return;
    born.current ??= performance.now();
    const t = Math.min(1, Math.max(0, (performance.now() - born.current - index * 60) / 420));
    const pop = t === 0 ? 0.001 : 1 + 2.4 * (t - 1) ** 3 + 1.4 * (t - 1) ** 2;
    const target = pop * (hover && !b.disabled ? 1.12 : 1);
    const next = g.scale.x + (target - g.scale.x) * (t < 1 ? 1 : 0.3);
    g.scale.setScalar(next);
    g.position.z = hover && !b.disabled ? 1.2 : 0;
    if (t < 1 || Math.abs(target - next) > 0.002) invalidate();
  });

  const accent = scene.accent;
  const fill = b.primary ? accent : hover ? (b.danger ? scene.danger : accent) : scene.tile;
  const fillOpacity = b.primary || hover ? 1 : 0.85;
  const opacity = b.disabled ? 0.35 : 1;
  const iconColor = b.primary || hover ? "#ffffff" : scene.foreground;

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
    <group ref={group} position={[0, y, 0]} scale={0.001}>
      <mesh
        geometry={rim}
        position={[0, 0, -0.05]}
        onPointerOver={enter}
        onPointerOut={leave}
        onPointerDown={(e) => e.stopPropagation()}
        onClick={(e) => {
          e.stopPropagation();
          if (!b.disabled) b.onClick();
        }}
      >
        <meshBasicMaterial
          color={b.primary || hover ? fill : scene.tileRim}
          transparent
          opacity={opacity * (b.primary ? 0.55 : 0.9)}
          depthWrite={false}
          toneMapped={false}
        />
      </mesh>
      <mesh geometry={tile} raycast={() => null}>
        <meshBasicMaterial color={new Color(fill)} transparent opacity={opacity * fillOpacity} depthWrite={false} toneMapped={false} />
      </mesh>
      {icon && (
        <mesh position={[0, 0, 0.05]} raycast={() => null}>
          <planeGeometry args={[TILE * 0.55, TILE * 0.55]} />
          <meshBasicMaterial map={icon} color={iconColor} transparent opacity={opacity} depthWrite={false} toneMapped={false} />
        </mesh>
      )}
      {hover && label && (
        <mesh position={[TILE / 2 + 4 + (label.aspect * 10) / 2, 0, 0.1]} raycast={() => null}>
          <planeGeometry args={[label.aspect * 10, 10]} />
          <meshBasicMaterial map={label.tex} transparent depthWrite={false} toneMapped={false} />
        </mesh>
      )}
    </group>
  );
}
