import { useMemo } from "react";
import { BufferAttribute, BufferGeometry, CanvasTexture, ExtrudeGeometry, Shape, SRGBColorSpace } from "three";

interface Props {
  size: [number, number];
  maxHeight: number;
  label: string;
}

const PX_PER_MM = 4;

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

/**
 * Textured build plate (speckled PEI look), engraved grid every 10 mm and
 * the Brixell mark, sitting on the printer's heated bed. Drawn once into a
 * canvas texture, so it costs one draw call.
 */
function plateTexture(w: number, d: number): CanvasTexture | null {
  if (typeof document === "undefined") return null;
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(w * PX_PER_MM);
  canvas.height = Math.round(d * PX_PER_MM);
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;
  const W = canvas.width;
  const H = canvas.height;
  const r = 6 * PX_PER_MM;

  ctx.save();
  ctx.beginPath();
  ctx.roundRect(0, 0, W, H, r);
  ctx.clip();
  const g = ctx.createLinearGradient(0, 0, W, H);
  g.addColorStop(0, "#2b2a33");
  g.addColorStop(1, "#1e1f27");
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, W, H);

  // PEI speckles, seeded so the plate looks the same every time.
  let seed = 7;
  const rand = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  for (let i = 0; i < (W * H) / 90; i++) {
    const a = rand() * 0.09;
    ctx.fillStyle = rand() > 0.5 ? `rgba(255,236,200,${a})` : `rgba(0,0,0,${a * 1.4})`;
    ctx.fillRect(rand() * W, rand() * H, 1.3, 1.3);
  }

  // Grid: thin every 10 mm, stronger every 50 mm. The canvas Y runs down,
  // the bed Y runs up, so lines are mirrored on Y.
  for (let mm = 0; mm <= Math.max(w, d); mm += 10) {
    const major = mm % 50 === 0;
    ctx.strokeStyle = major ? "rgba(190,180,255,0.16)" : "rgba(255,255,255,0.05)";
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

  // Origin corner marker.
  ctx.strokeStyle = "rgba(255,120,120,0.55)";
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.moveTo(4, H - 4);
  ctx.lineTo(18 * PX_PER_MM, H - 4);
  ctx.stroke();
  ctx.strokeStyle = "rgba(120,255,170,0.55)";
  ctx.beginPath();
  ctx.moveTo(4, H - 4);
  ctx.lineTo(4, H - 18 * PX_PER_MM);
  ctx.stroke();

  // Engraved mark, front center.
  ctx.font = `600 ${7 * PX_PER_MM}px ui-sans-serif, -apple-system, "Segoe UI", sans-serif`;
  ctx.textAlign = "center";
  ctx.fillStyle = "rgba(255,255,255,0.07)";
  ctx.fillText("B R I X E L L", W / 2, H - 9 * PX_PER_MM);
  ctx.restore();

  const tex = new CanvasTexture(canvas);
  tex.colorSpace = SRGBColorSpace;
  tex.anisotropy = 8;
  return tex;
}

/** Printer name printed on the front of the bed (no web font needed). */
function labelTexture(text: string): { texture: CanvasTexture; aspect: number } | null {
  if (typeof document === "undefined") return null;
  const canvas = document.createElement("canvas");
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;
  const font = '600 48px ui-sans-serif, -apple-system, "Segoe UI", sans-serif';
  ctx.font = font;
  const label = text.toUpperCase();
  canvas.width = Math.ceil(ctx.measureText(label).width + 24);
  canvas.height = 64;
  ctx.font = font;
  ctx.fillStyle = "rgba(170,160,215,0.75)";
  ctx.textBaseline = "middle";
  ctx.fillText(label, 12, 34);
  const texture = new CanvasTexture(canvas);
  texture.colorSpace = SRGBColorSpace;
  return { texture, aspect: canvas.width / canvas.height };
}

export function Bed({ size: [w, d], maxHeight, label }: Props) {
  const texture = useMemo(() => plateTexture(w, d), [w, d]);
  const labelTex = useMemo(() => labelTexture(label), [label]);

  const base = useMemo(() => {
    const m = 14;
    const g = new ExtrudeGeometry(roundedRect(-m, -m - 8, w + 2 * m, d + 2 * m + 8, 12), {
      depth: 8,
      bevelEnabled: true,
      bevelSize: 1.5,
      bevelThickness: 1.5,
      bevelSegments: 3,
      curveSegments: 10,
    });
    g.translate(0, 0, -11.5);
    return g;
  }, [w, d]);

  const plate = useMemo(() => {
    const g = new ExtrudeGeometry(roundedRect(0, 0, w, d, 6), { depth: 1.6, bevelEnabled: false, curveSegments: 10 });
    g.translate(0, 0, -1.6);
    return g;
  }, [w, d]);

  const volume = useMemo(() => {
    const h = maxHeight;
    const c = [
      [0, 0],
      [w, 0],
      [w, d],
      [0, d],
    ];
    const pts: number[] = [];
    for (let i = 0; i < 4; i++) {
      const [x1, y1] = c[i]!;
      const [x2, y2] = c[(i + 1) % 4]!;
      pts.push(x1!, y1!, h, x2!, y2!, h, x1!, y1!, 0, x1!, y1!, h);
    }
    const g = new BufferGeometry();
    g.setAttribute("position", new BufferAttribute(new Float32Array(pts), 3));
    return g;
  }, [w, d, maxHeight]);

  return (
    <group>
      <mesh geometry={base} receiveShadow>
        <meshStandardMaterial color="#15161d" roughness={0.6} metalness={0.4} />
      </mesh>
      <mesh geometry={plate}>
        <meshStandardMaterial color="#1b1c23" roughness={0.8} metalness={0.2} />
      </mesh>
      <mesh position={[w / 2, d / 2, 0.02]} receiveShadow>
        <planeGeometry args={[w, d]} />
        <meshStandardMaterial map={texture} transparent roughness={0.85} metalness={0.1} />
      </mesh>
      {labelTex && (
        <mesh position={[w / 2, -12.5, 0.05]}>
          <planeGeometry args={[labelTex.aspect * 6, 6]} />
          <meshBasicMaterial map={labelTex.texture} transparent depthWrite={false} />
        </mesh>
      )}
      <lineSegments geometry={volume}>
        <lineBasicMaterial color="#8b84c9" transparent opacity={0.22} />
      </lineSegments>
    </group>
  );
}
