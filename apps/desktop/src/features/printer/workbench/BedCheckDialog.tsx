import { CheckCircle2, CircleHelp, Loader2, TriangleAlert } from "@/components/icons";
import { useCallback, useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { confirm } from "@/components/ui/confirm";
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { InlineLoader } from "@/components/ui/LoadingIndicator";
import { Switch } from "@/components/ui/switch";
import { t } from "@/i18n";
import { cn } from "@/lib/utils";
import { asAppError } from "../../slicer/api";
import { type PrinterDetail } from "../cloudApi";
import { printerApi } from "../printerApi";
import { errorText } from "../cloudErrorText";
import { forgetPlace } from "./headPosition";
import {
  areaLabel,
  bedApi,
  isPartlyClear,
  unseenPlaces,
  type BedCalibration,
  type BedReport,
  type Burst,
  type CalibrationResult,
  type Corners,
  type PlateSetup,
} from "./bedApi";
import { defaultPositions, FRAME_HEIGHT, FRAME_WIDTH, photographPlate, type BedStage } from "./bedMotion";
import { bedReportText } from "./bedText";
import { useCameraStream } from "./useCameraStream";

const tx = () => t.printer.bed;

/** What a pass over the positions is for. */
type Purpose = "check" | "learn" | "prove";

type Step =
  | { kind: "loading" }
  | { kind: "unsupported" }
  | { kind: "ready" }
  | { kind: "intro" }
  | { kind: "running"; purpose: Purpose; stage: BedStage; at: number; of: number }
  | { kind: "corners"; session: string; positions: number[]; refused: CalibrationResult | null; saving: boolean }
  | { kind: "prove" }
  | { kind: "result"; purpose: Purpose; report: BedReport }
  | { kind: "problem"; purpose: Purpose; text: string };

export interface BedCheckDialogProps {
  printer: PrinterDetail;
  onClose: () => void;
  onReport?: (report: BedReport) => void;
  /** Set when a print waits for the answer: it goes on by the camera's word or the person's. */
  onApproved?: (by: "camera" | "person") => void;
}

/** Shows the empty plate to the camera once, then checks it before prints. */
export function BedCheckDialog({ printer, onClose, onReport, onApproved }: BedCheckDialogProps) {
  const printerId = printer.printer.id;
  const [width, depth] = printer.device.buildVolume ?? [260, 260, 260];
  const { containerRef, start: startCamera, stop: stopCamera, capture, state: camera } = useCameraStream(printerId);
  const [step, setStep] = useState<Step>(() => ({
    kind: printer.features.camera === false || printer.features.axisMove === false ? "unsupported" : "loading",
  }));
  const [calibration, setCalibration] = useState<BedCalibration | null>(null);
  const [pictures, setPictures] = useState<Record<number, string>>({});
  const [setup, setSetup] = useState<PlateSetup>(() => firstGuess(printer.printer.model, width, depth));
  const [askLift, setAskLift] = useState<((up: boolean) => void) | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const beganRef = useRef(false);

  const run = useCallback(
    async (purpose: Purpose, positions: number[]) => {
      abortRef.current?.abort();
      const controller = new AbortController();
      abortRef.current = controller;
      const { signal } = controller;
      const learning = purpose === "learn";
      setPictures({});
      setStep({ kind: "running", purpose, stage: "camera", at: 0, of: positions.length });
      const problem = (text: string) => {
        if (!signal.aborted) setStep({ kind: "problem", purpose, text });
      };
      try {
        const session = await bedApi.start(printerId);
        if (signal.aborted) return;
        const result = await photographPlate({
          positions,
          rounds: learning ? 2 : 1,
          signal,
          onStage: (stage, at, of) => setStep({ kind: "running", purpose, stage, at, of }),
          startCamera,
          capture: () => capture(FRAME_WIDTH, FRAME_HEIGHT),
          lightOn: () => printerApi.setLight(printerId, null, true),
          move: (axis, direction, mm) => {
            // These moves are not followed on the axis tab.
            forgetPlace(printerId);
            return printerApi.moveAxis(printerId, axis, direction, mm);
          },
          alwaysConfirmLift: learning,
          confirmLift: () =>
            new Promise<boolean>((resolve) => {
              const answer = (up: boolean) => {
                setAskLift(null);
                resolve(up);
              };
              signal.addEventListener("abort", () => answer(false), { once: true });
              setAskLift(() => answer);
            }),
          onPictures: async (position, round, burst) => {
            await bedApi.addPictures(session, position, round, burst);
            if (round === 0) {
              const url = toImage(burst);
              setPictures((all) => ({ ...all, [position]: url }));
            }
          },
        });
        if (signal.aborted || result.kind === "cancelled") return;
        if (result.kind === "failed") return problem(errorText(asAppError(result.error)));
        if (result.kind !== "done") return problem(tx().problems[result.kind]);
        if (learning) {
          setSetup((s) => ({ ...s, markedAtMm: positions.at(-1) ?? 0 }));
          setStep({ kind: "corners", session, positions, refused: null, saving: false });
          return;
        }
        const report = await bedApi.finish(session, purpose === "prove");
        if (signal.aborted) return;
        if (purpose === "prove") setCalibration(await bedApi.calibration(printerId));
        else onReport?.(report);
        // A print is waiting and the plate is clear: nothing to ask.
        if (purpose === "check" && report.status === "clear" && onApproved) return onApproved("camera");
        setStep({ kind: "result", purpose, report });
      } catch (e) {
        problem(errorText(asAppError(e)));
      } finally {
        void stopCamera();
      }
    },
    [printerId, startCamera, stopCamera, capture, onReport, onApproved],
  );

  useEffect(() => {
    if (beganRef.current || step.kind !== "loading") return;
    beganRef.current = true;
    void bedApi.calibration(printerId).then(
      (known) => {
        setCalibration(known);
        if (!known) return setStep({ kind: "intro" });
        setSetup(known.setup);
        if (onApproved) void run("check", known.positions);
        else setStep({ kind: "ready" });
      },
      (e: unknown) => setStep({ kind: "problem", purpose: "check", text: errorText(asAppError(e)) }),
    );
  }, [step.kind, printerId, onApproved, run]);

  const cancel = () => {
    abortRef.current?.abort();
    onClose();
  };
  useEffect(() => () => abortRef.current?.abort(), []);

  const check = () => calibration && void run("check", calibration.positions);
  const learn = () => setStep({ kind: "intro" });

  const save = async () => {
    if (step.kind !== "corners") return;
    setStep({ ...step, saving: true, refused: null });
    try {
      const result = await bedApi.saveCalibration(step.session, setup);
      if (result.kind === "saved") {
        setCalibration(await bedApi.calibration(printerId));
        setStep({ kind: "prove" });
      } else setStep({ ...step, saving: false, refused: result });
    } catch (e) {
      setStep({ kind: "problem", purpose: "learn", text: errorText(asAppError(e)) });
    }
  };

  const forget = async () => {
    const choice = await confirm({
      tone: "warning",
      title: t.warnings.clearBedRefTitle,
      description: t.warnings.clearBedRefDesc,
      choices: [
        { id: "cancel", label: t.warnings.cancel, variant: "ghost" },
        { id: "clear", label: t.warnings.clearBedRefConfirm, variant: "destructive" },
      ],
    });
    if (choice !== "clear") return;
    await bedApi.forget(printerId).catch(() => undefined);
    setCalibration(null);
    setSetup(firstGuess(printer.printer.model, width, depth));
    learn();
  };

  const running = step.kind === "running";
  // Corners left where they started would make the check watch the wrong area.
  const marked = setup.corners.every((corner, i) => corner !== UNKNOWN_CORNERS[i]);
  const learning = step.kind === "intro" || step.kind === "corners" || step.kind === "prove" || (running && step.purpose !== "check");
  // Only the hidden part is left for the person to look at.
  const partly = step.kind === "result" && isPartlyClear(step.report);
  const personSends = onApproved && (
    <Button variant={partly ? "default" : "outline"} onClick={() => onApproved("person")}>
      {partly ? tx().sendPartly : tx().sendNow}
    </Button>
  );

  return (
    <Dialog open onOpenChange={(open) => !open && cancel()}>
      <DialogContent
        className={step.kind === "corners" ? "max-w-4xl" : "max-w-2xl"}
        closeLabel={t.printer.close}
        // A stray click must not leave the bed halfway.
        onInteractOutside={(e) => e.preventDefault()}
      >
        <DialogHeader>
          <DialogTitle>{step.kind === "corners" ? tx().cornersTitle : step.kind === "prove" ? tx().proveTitle : learning ? tx().learnTitle : tx().title}</DialogTitle>
          <DialogDescription>{step.kind === "corners" ? (marked ? tx().cornersKnown : tx().cornersBody) : printer.printer.name}</DialogDescription>
        </DialogHeader>

        <DialogBody className="flex flex-col gap-4 pb-4">
          <div className={cn("relative aspect-video w-full overflow-hidden rounded-3xl bg-black", !running && "hidden")}>
            <div ref={containerRef} className="h-full w-full" />
            {camera !== "live" && <div className="absolute inset-0 grid place-items-center text-sm text-white/70">{tx().stages.camera}</div>}
          </div>

          {step.kind === "loading" && <InlineLoader size="md" label={t.printer.checking} />}
          {step.kind === "unsupported" && <p className="text-sm">{tx().unsupported}</p>}

          {step.kind === "ready" && (
            <div className="flex flex-col gap-1.5 rounded-3xl bg-foreground/[0.04] p-5">
              <p className="font-medium">{tx().readyTitle}</p>
              <p className="text-sm text-pretty text-muted-foreground">{tx().readyBody}</p>
            </div>
          )}

          {step.kind === "intro" && (
            <div className="flex flex-col gap-4 rounded-3xl bg-foreground/[0.04] p-5">
              <p className="text-sm text-pretty">{tx().learnBody}</p>
              <ol className="flex flex-col gap-2 text-sm">
                {tx().learnSteps.map((line, i) => (
                  <li key={line} className="flex gap-3">
                    <span className="font-num text-muted-foreground">{i + 1}</span>
                    {line}
                  </li>
                ))}
              </ol>
            </div>
          )}

          {step.kind === "running" && !askLift && (
            <div role="status" className="flex items-center gap-3 text-sm">
              <Loader2 className="size-4 animate-spin text-primary" />
              <span className="font-medium">{tx().stages[step.stage]}</span>
              {step.stage === "position" && <span className="font-num text-muted-foreground">{tx().stepOf(step.at + 1, step.of)}</span>}
            </div>
          )}

          {askLift && (
            <div role="alertdialog" aria-label={tx().liftTitle} className="flex flex-col gap-3 rounded-3xl bg-warning/10 p-5">
              <div>
                <p className="font-medium">{tx().liftTitle}</p>
                <p className="text-sm text-pretty text-muted-foreground">{tx().liftBody}</p>
              </div>
              <div className="flex gap-2">
                <Button onClick={() => askLift(true)}>{tx().liftYes}</Button>
                <Button variant="outline" onClick={() => askLift(false)}>
                  {tx().liftNo}
                </Button>
              </div>
            </div>
          )}

          {step.kind === "corners" && (
            <>
              <CornerEditor setup={setup} positions={step.positions} pictures={pictures} onChange={setSetup} />
              {step.refused && step.refused.kind !== "saved" && (
                <p role="alert" className="text-sm text-destructive">
                  {tx().results[step.refused.kind]} {step.refused.kind === "notRepeatable" && step.refused.reasons.map((r) => tx().reasons[r]).join(" ")}
                </p>
              )}
            </>
          )}

          {step.kind === "prove" && <p className="rounded-3xl bg-foreground/[0.04] p-5 text-sm text-pretty">{tx().proveBody}</p>}

          {step.kind === "result" && (
            <Result report={step.report} proving={step.purpose === "prove"} setup={setup} pictures={pictures} waiting={!!onApproved} />
          )}

          {step.kind === "problem" && (
            <div role="alert" className="flex items-start gap-3 rounded-3xl bg-warning/10 p-5 text-sm">
              <TriangleAlert className="mt-0.5 size-4 shrink-0 text-warning" />
              <p>
                {step.text} {onApproved && tx().notSent}
              </p>
            </div>
          )}
        </DialogBody>

        <DialogFooter>
          {step.kind === "ready" && (
            <>
              <Button variant="ghost" onClick={() => void forget()}>
                {tx().forget}
              </Button>
              {calibration && !calibration.proven && (
                <Button variant="outline" onClick={() => setStep({ kind: "prove" })}>
                  {tx().proveOpen}
                </Button>
              )}
              <Button onClick={check}>{tx().begin}</Button>
            </>
          )}
          {step.kind === "intro" && <Button onClick={() => void run("learn", defaultPositions(depth))}>{tx().learnBegin}</Button>}
          {running && (
            <Button variant="outline" onClick={cancel}>
              {tx().cancel}
            </Button>
          )}
          {step.kind === "corners" && (
            <>
              <Button variant="ghost" onClick={learn}>
                {tx().learnAgain}
              </Button>
              <Button disabled={step.saving || !marked} onClick={() => void save()}>
                {step.saving && <Loader2 className="animate-spin" />}
                {tx().save}
              </Button>
            </>
          )}
          {step.kind === "prove" && (
            <>
              <Button variant="ghost" onClick={onClose}>
                {tx().proveLater}
              </Button>
              <Button onClick={() => calibration && void run("prove", calibration.positions)}>{tx().proveBegin}</Button>
            </>
          )}
          {step.kind === "unsupported" && personSends}
          {step.kind === "problem" && (
            <>
              {personSends}
              <Button onClick={() => (step.purpose === "learn" || !calibration ? learn() : void run(step.purpose, calibration.positions))}>{tx().again}</Button>
            </>
          )}
          {step.kind === "result" && step.report.status !== "clear" && step.purpose === "check" && (
            <>
              <Button variant="ghost" onClick={learn}>
                {tx().learnAgain}
              </Button>
              {!partly && personSends}
              <Button variant={partly && personSends ? "outline" : "default"} onClick={check}>
                {tx().again}
              </Button>
              {partly && personSends}
            </>
          )}
          {step.kind === "result" && step.purpose === "prove" && step.report.status !== "occupied" && <Button onClick={learn}>{tx().learnAgain}</Button>}
          {step.kind === "result" && (step.purpose === "prove" ? step.report.status === "occupied" : step.report.status === "clear") && (
            <Button onClick={onClose}>{tx().done}</Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function Result({
  report,
  proving,
  setup,
  pictures,
  waiting,
}: {
  report: BedReport;
  proving: boolean;
  setup: PlateSetup;
  pictures: Record<number, string>;
  waiting: boolean;
}) {
  const good = report.status === (proving ? "occupied" : "clear");
  const shown = report.bestPoseMm ?? Number(Object.keys(pictures)[0]);
  const Icon = good ? CheckCircle2 : report.status === "occupied" ? TriangleAlert : CircleHelp;
  const headline = proving
    ? good
      ? tx().proven
      : tx().notProven
    : report.status === "occupied"
      ? tx().occupiedAt(areaLabel(report.area, setup))
      : report.status === "uncertain"
        ? isPartlyClear(report)
          ? tx().partlyClear
          : tx().uncertain
        : bedReportText(report);
  const details = isPartlyClear(report) ? [tx().lookAt(unseenPlaces(report))] : report.status === "uncertain" ? report.reasons.map((r) => tx().reasons[r]) : [];
  return (
    <>
      {pictures[shown] && (
        <div className="relative aspect-video overflow-hidden rounded-3xl bg-black">
          <img src={pictures[shown]} alt="" className="h-full w-full" />
          {report.outline && <Outline corners={report.outline} className="fill-warning/20 stroke-warning" />}
        </div>
      )}
      <div role="status" className={cn("flex items-start gap-3 rounded-3xl p-5", good ? "bg-success/10" : "bg-warning/10")}>
        <Icon className={cn("mt-0.5 size-5 shrink-0", good ? "text-success" : "text-warning")} />
        <div className="flex flex-col gap-1">
          <p className="font-medium">{headline}</p>
          {details.map((line) => (
            <p key={line} className="text-sm text-pretty text-muted-foreground">
              {line}
            </p>
          ))}
          {waiting && !good && <p className="text-sm text-muted-foreground">{tx().notSent}</p>}
        </div>
      </div>
    </>
  );
}

function Outline({ corners, className }: { corners: Corners; className?: string }) {
  return (
    <svg viewBox="0 0 100 100" preserveAspectRatio="none" className="pointer-events-none absolute inset-0 h-full w-full" aria-hidden="true">
      <polygon points={corners.map(([x, y]) => `${x * 100},${y * 100}`).join(" ")} className={className} strokeWidth={2} vectorEffect="non-scaling-stroke" />
    </svg>
  );
}

/** Room around the picture to drag a corner that is out of it. */
const MARGIN = 0.22;

function CornerEditor({
  setup,
  positions,
  pictures,
  onChange,
}: {
  setup: PlateSetup;
  positions: number[];
  pictures: Record<number, string>;
  onChange: (setup: PlateSetup) => void;
}) {
  const stageRef = useRef<HTMLDivElement | null>(null);
  const [outlines, setOutlines] = useState<(Corners | null)[]>([]);
  const others = positions.filter((p) => p !== setup.markedAtMm);

  useEffect(() => {
    let current = true;
    void bedApi.outlines(setup, positions).then(
      (all) => current && setOutlines(all),
      () => current && setOutlines([]),
    );
    return () => {
      current = false;
    };
  }, [setup, positions]);

  const place = (index: number, x: number, y: number) => {
    const inside = (v: number) => Math.min(1 + MARGIN, Math.max(-MARGIN, v));
    const corners = setup.corners.map((c, i) => (i === index ? [inside(x), inside(y)] : c)) as Corners;
    onChange({ ...setup, corners });
  };

  const span = 1 + 2 * MARGIN;
  const percent = (v: number) => `${((v + MARGIN) / span) * 100}%`;

  return (
    <div className="flex flex-col gap-4">
      <div ref={stageRef} className="relative mx-auto aspect-video w-full max-w-[72vh] touch-none overflow-hidden rounded-3xl bg-foreground/[0.06] select-none">
        <div className="absolute bg-black" style={{ left: percent(0), top: percent(0), width: `${100 / span}%`, height: `${100 / span}%` }}>
          {pictures[setup.markedAtMm] && <img src={pictures[setup.markedAtMm]} alt="" draggable={false} className="h-full w-full" />}
        </div>
        <Outline corners={setup.corners.map(([x, y]) => [(x + MARGIN) / span, (y + MARGIN) / span]) as Corners} className="fill-primary/10 stroke-primary" />
        {setup.corners.map(([x, y], i) => (
          <button
            key={tx().corners[i]}
            type="button"
            aria-label={tx().corners[i]}
            style={{ left: percent(x), top: percent(y) }}
            className="group/corner absolute grid size-11 -translate-1/2 cursor-grab place-items-center rounded-full outline-none active:cursor-grabbing"
            onPointerDown={(e) => e.currentTarget.setPointerCapture(e.pointerId)}
            onPointerMove={(e) => {
              const box = stageRef.current?.getBoundingClientRect();
              if (!box || !e.currentTarget.hasPointerCapture(e.pointerId)) return;
              place(i, ((e.clientX - box.left) / box.width) * span - MARGIN, ((e.clientY - box.top) / box.height) * span - MARGIN);
            }}
            onKeyDown={(e) => {
              const by = e.shiftKey ? 0.02 : 0.003;
              const move = { ArrowLeft: [-by, 0], ArrowRight: [by, 0], ArrowUp: [0, -by], ArrowDown: [0, by] }[e.key];
              if (!move) return;
              e.preventDefault();
              place(i, x + (move[0] ?? 0), y + (move[1] ?? 0));
            }}
          >
            <span className="size-4 rounded-full border-2 border-white bg-primary shadow-md ring-primary/50 transition-shadow group-hover/corner:ring-4 group-focus-visible/corner:ring-4" />
            <span className="pointer-events-none absolute top-full left-1/2 -translate-x-1/2 rounded-full bg-black/70 px-2 py-0.5 text-2xs whitespace-nowrap text-white">
              {tx().corners[i]}
            </span>
          </button>
        ))}
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-muted-foreground">{tx().othersHint}</p>
        <label className="flex items-center gap-2 text-sm">
          <Switch checked={setup.reversed} onCheckedChange={(reversed) => onChange({ ...setup, reversed })} />
          {tx().reversed}
        </label>
      </div>
      <div className="grid grid-cols-3 gap-3">
        {others.map((p) => {
          const outline = outlines[positions.indexOf(p)];
          return (
            <div key={p} className="relative aspect-video overflow-hidden rounded-2xl bg-black">
              {pictures[p] && <img src={pictures[p]} alt="" className="h-full w-full" />}
              {outline && <Outline corners={outline} className="fill-primary/10 stroke-primary" />}
            </div>
          );
        })}
      </div>
    </div>
  );
}

/** Only a start: each corner has to be dragged to its place. */
const UNKNOWN_CORNERS: Corners = [
  [0.2, 0.85],
  [0.8, 0.85],
  [0.66, 0.3],
  [0.34, 0.3],
];

/**
 * Plates seen by cameras built into the printer, with the bed all the way forward,
 * measured on real pictures. The front right corner of the Kobra 4 is behind its own body.
 */
const KNOWN_CORNERS: { match: RegExp; corners: Corners }[] = [
  {
    match: /kobra 4(?! ?(max|plus|pro))/i,
    corners: [
      [0.45, 0.625],
      [1.114, 0.624],
      [0.791, 0.255],
      [0.487, 0.254],
    ],
  },
];

function firstGuess(model: string | null, widthMm: number, depthMm: number): PlateSetup {
  const known = KNOWN_CORNERS.find((k) => k.match.test(model ?? ""));
  return { widthMm, depthMm, corners: known?.corners ?? UNKNOWN_CORNERS, markedAtMm: 0, reversed: false };
}

/** The first picture of a burst, to show on screen. */
function toImage({ width, height, pixels }: Burst): string {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx) return "";
  const image = ctx.createImageData(width, height);
  image.data.set(pixels.subarray(0, width * height * 4));
  ctx.putImageData(image, 0, 0);
  return canvas.toDataURL("image/jpeg", 0.85);
}
