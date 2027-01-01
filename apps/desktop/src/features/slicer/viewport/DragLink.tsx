import { useThree } from "@react-three/fiber";
import { useEffect, useLayoutEffect } from "react";
import type { DropHandlers, PartDrag, Scene } from "./PartDrag";

interface Props {
  drag: PartDrag;
  plates: { all: Scene["plates"]; names: string[]; open: number } & Pick<DropHandlers, "onOpenPart" | "onMoveToPlate">;
  bed: [number, number];
  selection: number[];
  onSelect: (id: number) => void;
  onMove: DropHandlers["onMove"];
}

/** Tells the hand that moves the parts what is on the plates now. */
export function DragLink({ drag, plates, bed, selection, onSelect, onMove }: Props) {
  const get = useThree((s) => s.get);
  useLayoutEffect(() => {
    const { all, names, open, onOpenPart, onMoveToPlate } = plates;
    drag.connect(get, { plates: all, names, open, bed, selection }, { onSelect: (id) => onSelect(id), onMove, onOpenPart, onMoveToPlate });
  }, [drag, get, plates, bed, selection, onSelect, onMove]);
  useEffect(() => () => drag.dispose(), [drag]);
  return null;
}
