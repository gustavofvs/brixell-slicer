import { useMemo } from "react";
import { BufferAttribute, BufferGeometry } from "three";

interface Props {
  size: [number, number];
  maxHeight: number;
}

/** Bed plate, 10 mm grid (stronger every 50 mm) and the build volume outline. */
export function Bed({ size: [w, d], maxHeight }: Props) {
  const grid = useMemo(() => {
    const minor: number[] = [];
    const major: number[] = [];
    for (let x = 0; x <= w + 0.01; x += 10) (x % 50 === 0 ? major : minor).push(x, 0, 0.01, x, d, 0.01);
    for (let y = 0; y <= d + 0.01; y += 10) (y % 50 === 0 ? major : minor).push(0, y, 0.01, w, y, 0.01);
    const geo = (pts: number[]) => {
      const g = new BufferGeometry();
      g.setAttribute("position", new BufferAttribute(new Float32Array(pts), 3));
      return g;
    };
    return { minor: geo(minor), major: geo(major) };
  }, [w, d]);

  const volume = useMemo(() => {
    const h = maxHeight;
    const c = [
      [0, 0], [w, 0], [w, d], [0, d],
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
      <mesh position={[w / 2, d / 2, -0.5]} receiveShadow>
        <boxGeometry args={[w, d, 1]} />
        <meshStandardMaterial color="#2b2f36" roughness={0.9} />
      </mesh>
      <lineSegments geometry={grid.minor}>
        <lineBasicMaterial color="#454b55" />
      </lineSegments>
      <lineSegments geometry={grid.major}>
        <lineBasicMaterial color="#6b7280" />
      </lineSegments>
      <lineSegments geometry={volume}>
        <lineBasicMaterial color="#6b7280" transparent opacity={0.35} />
      </lineSegments>
    </group>
  );
}
