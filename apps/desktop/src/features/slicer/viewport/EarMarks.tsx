import type { ThreeEvent } from "@react-three/fiber";
import { REACH } from "../ears/ears";
import type { EarsTool } from "../ears/useEars";

const RED = "#eb5757";

function Disc({ at: [x, y, r], color, opacity }: { at: [number, number, number]; color: string; opacity: number }) {
  return (
    // Drawn after the plate, which would cover something this close to it.
    <mesh position={[x, y, 0.2]} raycast={() => null} renderOrder={1}>
      <circleGeometry args={[r, 48]} />
      <meshBasicMaterial color={color} transparent opacity={opacity} depthWrite={false} />
    </mesh>
  );
}

/** Brim ears of every part, as the discs the first layer prints. */
export function EarDiscs({ ears, color }: { ears: [number, number, number][]; color: string }) {
  return ears.map((at, i) => <Disc key={i} at={at} color={color} opacity={0.75} />);
}

/** Brim ears tool: what a click would do, and the plate around the part to click on. */
export function EarMarks({ tool, color, accent }: { tool: EarsTool; color: string; accent: string }) {
  const { placement: p, footprint: f } = tool.object;
  const reach = REACH + tool.radius;
  const width = f.maxX - f.minX + 2 * reach;
  const depth = f.maxY - f.minY + 2 * reach;
  const at = (e: ThreeEvent<PointerEvent | MouseEvent>): [number, number] => [e.point.x, e.point.y];
  return (
    <>
      {tool.ears.map((ear, i) => (
        <Disc key={i} at={ear} color={i === tool.leaving ? RED : color} opacity={0.75} />
      ))}
      {tool.ghost && <Disc at={tool.ghost} color={accent} opacity={0.45} />}
      <mesh
        position={[p.x + (f.minX + f.maxX) / 2, p.y + (f.minY + f.maxY) / 2, 0.05]}
        onPointerMove={(e) => {
          e.stopPropagation();
          if (e.nativeEvent.buttons === 0) tool.hover(at(e), false);
        }}
        onPointerOut={() => tool.hover(null, false)}
        onClick={(e) => {
          e.stopPropagation();
          // A drag turns the camera.
          if (e.delta < 5) tool.click(at(e), false);
        }}
      >
        <planeGeometry args={[width, depth]} />
        <meshBasicMaterial transparent opacity={0} depthWrite={false} colorWrite={false} />
      </mesh>
    </>
  );
}
