import { useEffect, useMemo } from "react";
import type { MeshData } from "../api";
import type { ObjectPaint } from "../paint";
import { useLivePaint } from "../painting/live";
import { paintGeometry } from "../painting/overlay";

interface Props {
  mesh: MeshData;
  paint: ObjectPaint;
  slotColors: string[];
  /** Support and seam marks only show while the brush is out; colours always show. */
  marks: boolean;
}

/**
 * The painted triangles drawn again on top of the part, in their brush color.
 * Lives inside the part's own group, so it moves with the part.
 */
export function PaintOverlay({ mesh, paint, slotColors, marks }: Props) {
  const { geometry, retain } = useMemo(() => paintGeometry(mesh, paint, slotColors, marks), [mesh, paint, slotColors, marks]);
  useEffect(() => retain(), [retain]);

  return (
    <mesh geometry={geometry} raycast={() => null} renderOrder={1}>
      {/* Pulled toward the camera a little, so the paint never flickers against the part. */}
      <meshStandardMaterial vertexColors roughness={0.7} metalness={0} polygonOffset polygonOffsetFactor={-2} polygonOffsetUnits={-2} />
    </mesh>
  );
}

/** The stroke in progress, what a click would paint, and the brush itself. */
export function LivePaintOverlay({ id }: { id: number }) {
  const { stroke, hover, cursor } = useLivePaint(id);
  return (
    <>
      {stroke && (
        <mesh geometry={stroke.geometry} raycast={() => null} renderOrder={2}>
          <meshStandardMaterial vertexColors roughness={0.7} metalness={0} polygonOffset polygonOffsetFactor={-4} polygonOffsetUnits={-4} />
        </mesh>
      )}
      {hover && !stroke && (
        <mesh geometry={hover.geometry} raycast={() => null} renderOrder={3}>
          <meshBasicMaterial vertexColors transparent opacity={0.6} depthWrite={false} polygonOffset polygonOffsetFactor={-6} polygonOffsetUnits={-6} />
        </mesh>
      )}
      {cursor && (
        <mesh position={cursor.at} scale={cursor.radius} raycast={() => null} renderOrder={4}>
          <sphereGeometry args={[1, 32, 20]} />
          <meshBasicMaterial color={cursor.color} transparent opacity={0.28} depthWrite={false} />
        </mesh>
      )}
    </>
  );
}
