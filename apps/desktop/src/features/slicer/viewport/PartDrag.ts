import type { RootState } from "@react-three/fiber";
import { Plane, Raycaster, Vector2, Vector3, type Ray } from "three";
import { t } from "@/i18n";
import { boxOf } from "../geometry";
import { plateRef } from "../plateNames";
import type { PlateObject } from "../state";
import { DROP_ATTRIBUTE, setDropPlate, setHolding } from "../dropPlate";
import { plateOffsets } from "./plateOffsets";

/** Shorter than this many pixels is a click. */
const MIN_DRAG = 4;

export interface Scene {
  plates: PlateObject[][];
  names: string[];
  open: number;
  bed: [number, number];
  selection: number[];
}

export interface DropHandlers {
  onSelect: (id: number) => void;
  /** Parts moved around on the open plate. */
  onMove: (spots: Record<number, { x: number; y: number }>) => void;
  onMoveToPlate: (ids: number[], from: number, to: number, spots?: Record<number, { x: number; y: number }>) => void;
  /** A part of a closed plate was clicked. */
  onOpenPart: (plate: number, id: number) => void;
}

interface Shift {
  x: number;
  y: number;
}

/** Where the parts of `from` land, moved by `d`: on which plate, and at which of its millimetres. Null `plate` is between the plates. */
export function landing(scene: Scene, from: number, ids: number[], d: Shift): { plate: number | null; spots: Record<number, Shift> } {
  const { plates, bed } = scene;
  const parts = (plates[from] ?? []).filter((o) => ids.includes(o.id));
  const boxes = parts.map(boxOf);
  const box = {
    minX: Math.min(...boxes.map((b) => b.minX)) + d.x,
    maxX: Math.max(...boxes.map((b) => b.maxX)) + d.x,
    minY: Math.min(...boxes.map((b) => b.minY)) + d.y,
    maxY: Math.max(...boxes.map((b) => b.maxY)) + d.y,
  };
  const cx = (box.minX + box.maxX) / 2;
  const cy = (box.minY + box.maxY) / 2;
  // One more than there are plates: the last is the "new plate" one.
  const offsets = plateOffsets(plates.length + 1, from, bed);
  const found = offsets.findIndex(([x, y]) => cx >= x && cx <= x + bed[0] && cy >= y && cy <= y + bed[1]);
  const plate = found < 0 ? null : found;
  let [ox, oy] = [0, 0];
  if (plate !== null && plate !== from) {
    [ox, oy] = offsets[plate]!;
    // Let go over the edge, they go all the way in.
    const inside = (min: number, max: number, size: number) => (max - min > size ? 0 : Math.max(0, -min) - Math.max(0, max - size));
    ox -= inside(box.minX - ox, box.maxX - ox, bed[0]);
    oy -= inside(box.minY - oy, box.maxY - oy, bed[1]);
  }
  const round = (n: number) => Math.round(n * 100) / 100;
  const spots = Object.fromEntries(parts.map((o) => [o.id, { x: round(o.placement.x + d.x - ox), y: round(o.placement.y + d.y - oy) }]));
  return { plate, spots };
}

interface Move {
  from: number;
  ids: number[];
  shift: Shift;
  moved: boolean;
  target: number | null;
  /** Let go over a plate's button: where on the plate is not said. */
  button: boolean;
}

/**
 * Moves parts with the pointer, on the open plate and from any plate to any other.
 * While it goes on, only the drawing moves; the project hears of it when the parts
 * are let go. The arrows around a part go through here too (see `follow`).
 */
export class PartDrag {
  private get!: () => RootState;
  private scene: Scene = { plates: [[]], names: [], open: 0, bed: [1, 1], selection: [] };
  private handlers: DropHandlers | null = null;
  private still = false;
  private move: Move | null = null;
  private stop: (() => void) | null = null;

  /** The canvas it works on, what is on the plates now and who to tell. */
  connect(get: () => RootState, scene: Scene, handlers: DropHandlers): void {
    this.get = get;
    this.scene = scene;
    this.handlers = handlers;
  }

  /** Whether the plate that just opened was opened by a part in the hand: the view then stays where it is. */
  takeStill(): boolean {
    const was = this.still;
    this.still = false;
    return was;
  }

  /** The pointer went down on a part. `drags` is false while a tool has another use for dragging. */
  press(id: number, from: number, e: PointerEvent, at: Vector3, drags = true): void {
    this.stop?.();
    const { gl, camera, size } = this.get();
    const { open, selection } = this.scene;
    const together = from === open && selection.length > 1 && selection.includes(id);
    const down = { x: e.clientX, y: e.clientY };
    const move = this.begin(from, together ? [...selection] : [id]);
    // On a level with the point that was taken, so it stays under the pointer; below the eye, or the far side would answer.
    const level = new Plane(new Vector3(0, 0, 1), -Math.min(Math.max(at.z, 0), camera.position.z * 0.6));
    const caster = new Raycaster();
    const on = (x: number, y: number): Vector3 | null => {
      const r = gl.domElement.getBoundingClientRect();
      caster.setFromCamera(new Vector2(((x - r.left) / size.width) * 2 - 1, 1 - ((y - r.top) / size.height) * 2), camera);
      return (caster.ray as Ray).intersectPlane(level, new Vector3());
    };
    const start = on(down.x, down.y);
    const hint = document.createElement("div");
    hint.className = "pointer-events-none fixed top-0 left-0 z-50 hidden rounded-full bg-primary px-3 py-1.5 text-sm font-medium whitespace-nowrap text-primary-foreground shadow-lg";
    hint.setAttribute("aria-hidden", "true");

    const moving = (ev: PointerEvent) => {
      if (!drags || (!move.moved && Math.hypot(ev.clientX - down.x, ev.clientY - down.y) < MIN_DRAG)) return;
      if (!move.moved) {
        move.moved = true;
        document.body.append(hint);
        if (from === open && !together) this.handlers?.onSelect(id);
      }
      const button = buttonAt(ev.clientX, ev.clientY);
      const pt = on(ev.clientX, ev.clientY);
      if (pt && start) this.shift(move, { x: pt.x - start.x, y: pt.y - start.y }, button);
      const to = move.target;
      hint.classList.toggle("hidden", to === null);
      if (to !== null) hint.textContent = to === this.scene.plates.length ? t.plates.dropNew : t.plates.dropOn(plateRef(this.scene.names, to));
      // Beside the pointer, on the side that has room.
      const left = ev.clientX + 18 + hint.offsetWidth > window.innerWidth - 8 ? ev.clientX - 14 - hint.offsetWidth : ev.clientX + 18;
      hint.style.transform = `translate(${left}px, ${Math.max(8, ev.clientY - 40)}px)`;
    };
    const up = (ev: PointerEvent) => {
      if (ev.button !== 0) return;
      this.stop?.();
      if (move.moved) this.finish(move);
      else if (from !== open) {
        this.still = true;
        this.handlers?.onOpenPart(from, id);
      } else if (together) this.handlers?.onSelect(id);
    };
    const cancel = () => {
      this.stop?.();
      this.release(move);
    };
    const key = (ev: KeyboardEvent) => {
      if (ev.key !== "Escape" || !move.moved) return;
      ev.preventDefault();
      ev.stopPropagation();
      cancel();
    };
    this.orbit(false);
    window.addEventListener("pointermove", moving);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", cancel);
    window.addEventListener("keydown", key, { capture: true });
    this.stop = () => {
      this.stop = null;
      window.removeEventListener("pointermove", moving);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", cancel);
      window.removeEventListener("keydown", key, { capture: true });
      hint.remove();
      this.orbit(true);
    };
  }

  /** The arrows moved a part of the open plate this far from where it was. */
  follow(id: number, shift: Shift): void {
    if (!this.move) {
      const { open, selection } = this.scene;
      this.move = this.begin(open, selection.includes(id) ? [...selection] : [id]);
      this.move.moved = true;
    }
    this.shift(this.move, shift, null);
  }

  /** The arrows were let go. */
  drop(cancelled: boolean): void {
    const move = this.move;
    if (!move) return;
    if (cancelled) this.release(move);
    else this.finish(move);
  }

  /** The view is going away. */
  dispose(): void {
    this.stop?.();
    setDropPlate(null);
    setHolding(false);
  }

  private begin(from: number, ids: number[]): Move {
    return (this.move = { from, ids, shift: { x: 0, y: 0 }, moved: false, target: null, button: false });
  }

  private orbit(enabled: boolean) {
    const controls = this.get().controls as { enabled: boolean } | null;
    if (controls) controls.enabled = enabled;
  }

  private shift(move: Move, shift: Shift, button: number | null) {
    move.shift = shift;
    move.button = button !== null;
    const to = button ?? landing(this.scene, move.from, move.ids, shift).plate;
    move.target = to === move.from ? null : to;
    setHolding(true);
    setDropPlate(move.target);
    this.draw(move, shift);
  }

  /** Puts the drawing of the parts, and of what goes with them, this far from their place. */
  private draw(move: Move, { x, y }: Shift) {
    const { scene, invalidate } = this.get();
    for (const o of this.scene.plates[move.from] ?? []) {
      if (!move.ids.includes(o.id)) continue;
      const part = scene.getObjectByName(`obj-${o.id}`);
      if (part) part.position.set(o.placement.x + x, o.placement.y + y, part.position.z);
      scene.getObjectByName(`with-${o.id}`)?.position.set(x, y, 0);
    }
    invalidate();
  }

  /** Back where they were. The project then says where they go. */
  private release(move: Move) {
    this.move = null;
    setDropPlate(null);
    setHolding(false);
    this.draw(move, { x: 0, y: 0 });
  }

  private finish(move: Move) {
    const { from, ids, target, button, shift } = move;
    const { spots } = landing(this.scene, from, ids, shift);
    this.release(move);
    const on = this.handlers;
    if (!on || (shift.x === 0 && shift.y === 0)) return;
    // Over a button the plate may be out of sight: the view goes there. Over their own they stay where they were.
    if (button) return target === null ? undefined : on.onMoveToPlate(ids, from, target);
    if (target === null && from === this.scene.open) return on.onMove(spots);
    this.still = (target ?? from) !== this.scene.open;
    on.onMoveToPlate(ids, from, target ?? from, spots);
  }
}

function buttonAt(x: number, y: number): number | null {
  const found = document.elementFromPoint(x, y)?.closest(`[${DROP_ATTRIBUTE}]`)?.getAttribute(DROP_ATTRIBUTE);
  return found ? Number(found) : null;
}
