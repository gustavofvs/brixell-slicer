import { Home, MoveDown, MoveLeft, MoveRight, MoveUp } from "@/components/icons";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { t } from "@/i18n";
import { cn } from "@/lib/utils";
import type { BedModel } from "../../slicer/viewport/bedModels";
import type { MoveAxis, MoveDirection } from "../cloudApi";
import { HeightMap, PlateMap } from "./HeadMap";
import { afterMove, reach, type HeadPlace, type Spot, type Volume } from "./headPosition";
import { pillBtn } from "./pillStyles";

interface AxisControlCardProps {
  online: boolean;
  busy: boolean;
  /** Why the printer takes no orders from here, when it is on but locked. */
  lockedText?: string;
  /** Null when nobody knows the size of this printer's plate: the drawing stays out. */
  volume: Volume | null;
  bed: BedModel;
  place: HeadPlace;
  onMove: (axis: MoveAxis, direction: MoveDirection, distanceMm: number) => Promise<void>;
  onHomeAll: () => Promise<void>;
  onDisengage: () => Promise<void>;
  onCorrect: (spot: Spot) => void;
}

const STEPS = [1, 10, 50] as const;

type Jog = { axis: "x" | "y" | "z"; direction: "negative" | "positive" };

const key = "glass size-13 rounded-2xl text-foreground hover:bg-accent [&_svg]:size-5.5!";
/** Each axis keeps the color it has on the plate in the slicer. */
const AXIS_COLOR = { x: "text-axis-x", y: "text-axis-y", z: "text-axis-z" } as const;

export function AxisControlCard({ online, busy, lockedText, volume, bed, place, onMove, onHomeAll, onDisengage, onCorrect }: AxisControlCardProps) {
  const [step, setStep] = useState<number>(10);
  const [working, setWorking] = useState(false);
  const [aimed, setAimed] = useState<Jog | null>(null);
  const [placing, setPlacing] = useState(false);
  const [atEdge, setAtEdge] = useState(false);
  const tx = t.printer.workbench.axis;

  const locked = !online || busy || lockedText !== undefined;
  const off = locked || working || placing;
  const lockMessage = !online ? tx.lockedOffline : (lockedText ?? (busy ? tx.lockedBusy : null));
  // A print that starts meanwhile ends the correction.
  const correcting = placing && !locked;

  const run = async (fn: () => Promise<void>) => {
    setAtEdge(false);
    setWorking(true);
    try {
      await fn();
    } finally {
      setWorking(false);
    }
  };

  const ahead = aimed && !off ? afterMove(place, aimed.axis, aimed.direction, reach(place, aimed.axis, aimed.direction, step, volume), volume) : null;

  const jog = (axis: Jog["axis"], direction: Jog["direction"], label: string, Icon: typeof MoveUp, className?: string) => {
    const aim = () => setAimed({ axis, direction });
    const leave = () => setAimed((a) => (a?.axis === axis && a.direction === direction ? null : a));
    return (
      // The wrapper hears the pointer leave even while the button is off.
      <span className={className} onPointerEnter={aim} onPointerLeave={leave} onFocus={aim} onBlur={leave}>
        <Button
          variant="ghost"
          className={cn(key, "flex-col gap-0.5 [&_svg]:size-6.5!")}
          disabled={off}
          aria-label={label}
          onClick={() => {
            const distance = reach(place, axis, direction, step, volume);
            if (distance === 0) setAtEdge(true);
            else void run(() => onMove(axis, direction, distance));
          }}
        >
          <Icon className={AXIS_COLOR[axis]} />
          <span aria-hidden="true" className="text-[11px] leading-none font-semibold">
            {axis.toUpperCase()}
          </span>
        </Button>
      </span>
    );
  };

  const home = (axis: "xy" | "z", label: string, className?: string) => (
    <Button
      variant="ghost"
      className={cn(key, className)}
      disabled={off}
      aria-label={label}
      title={label}
      onClick={() => void run(() => onMove(axis, "home", 0))}
    >
      <Home />
    </Button>
  );

  const xyText = correcting ? tx.placeHint : place.xy ? tx.xyAt(place.xy[0], place.xy[1]) : tx.xyUnknown;

  return (
    <section className="flex flex-col gap-4">
      {lockMessage && (
        <p className="rounded-lg bg-muted px-4 py-2.5 text-sm" role="status">
          {lockMessage}
        </p>
      )}

      <div className="stage flex flex-wrap items-start justify-center gap-x-14 gap-y-8 rounded-2xl px-6 py-8 max-[1040px]:gap-x-6 max-[1040px]:px-3">
        {/* Seen from above, like the plate in the slicer: X left and right, Y front and back, Z beside it. */}
        <div className="flex flex-col items-center gap-4">
          <div role="group" aria-label={tx.xyLabel} className="grid grid-cols-[auto_auto_auto] place-items-center gap-2.5">
            {jog("y", "positive", "+Y", MoveUp, "col-start-2")}
            {jog("x", "negative", "-X", MoveLeft, "col-start-1 row-start-2")}
            {volume ? (
              <PlateMap
                key={correcting ? "placing" : "showing"}
                volume={volume}
                model={bed}
                at={place.xy}
                target={ahead?.xy ?? null}
                onPlace={
                  correcting
                    ? (spot) => {
                        onCorrect(spot);
                        setPlacing(false);
                      }
                    : undefined
                }
                onCancel={() => setPlacing(false)}
                className={cn("col-start-2 row-start-2 h-auto max-h-96 w-80 transition-opacity max-[1040px]:w-72", locked && "opacity-60")}
              />
            ) : (
              <p className="col-start-2 row-start-2 grid size-72 place-items-center rounded-2xl bg-foreground/[0.05] p-8 text-center text-sm text-pretty text-muted-foreground">
                {tx.noPlate}
              </p>
            )}
            {jog("x", "positive", "+X", MoveRight, "col-start-3 row-start-2")}
            {/* Home is the front-left corner, so its key sits there. */}
            {home("xy", tx.homeXy, "col-start-1 row-start-3")}
            {jog("y", "negative", "-Y", MoveDown, "col-start-2 row-start-3")}
          </div>
          {volume && (
            <p className="max-w-80 text-center text-sm text-pretty tabular-nums" aria-live="polite">
              {xyText}
            </p>
          )}
        </div>

        <div className="flex w-40 flex-col items-center gap-4">
          <div role="group" aria-label={tx.zLabel} className="flex flex-col items-center gap-2.5">
            {jog("z", "positive", "+Z", MoveUp)}
            {volume && <HeightMap height={volume[2]} at={place.z} target={ahead?.z ?? null} className={cn("h-80 w-auto max-[1040px]:h-72", locked && "opacity-60")} />}
            <div className="flex gap-2.5">
              {jog("z", "negative", "-Z", MoveDown)}
              {home("z", tx.homeZ)}
            </div>
          </div>
          {volume && (
            <p className="text-center text-sm tabular-nums" aria-live="polite">
              {place.z === null ? tx.zUnknown : tx.zAt(place.z)}
            </p>
          )}
        </div>
      </div>

      {volume && (
        <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-2">
          <p className="max-w-[68ch] flex-1 basis-80 text-sm text-pretty text-muted-foreground" role={atEdge ? "status" : undefined}>
            {atEdge ? tx.edge : tx.estimated}
          </p>
          <Button size="sm" variant="ghost" className={pillBtn(correcting ? "active" : "default")} disabled={locked || working} onClick={() => setPlacing(!correcting)}>
            {correcting ? tx.placeCancel : tx.place}
          </Button>
        </div>
      )}

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2" role="group" aria-label={tx.step}>
          <span className="text-sm text-muted-foreground">{tx.step}</span>
          {STEPS.map((s) => (
            <Button
              key={s}
              size="sm"
              variant="ghost"
              aria-pressed={step === s}
              disabled={off}
              className={cn("tabular-nums", pillBtn(step === s ? "active" : "default"))}
              onClick={() => setStep(s)}
            >
              {s} mm
            </Button>
          ))}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button size="sm" variant="ghost" className={pillBtn()} disabled={off} title={tx.disengageHint} onClick={() => void run(onDisengage)}>
            {tx.disengage}
          </Button>
          <Button size="sm" variant="ghost" className={pillBtn()} disabled={off} onClick={() => void run(onHomeAll)}>
            {tx.homeAll}
          </Button>
        </div>
      </div>
    </section>
  );
}
