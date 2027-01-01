import "./fonts.css";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { ChevronLeft, ChevronRight } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { DialogBody, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input, inputClass } from "@/components/ui/input";
import { Slider } from "@/components/ui/slider";
import { Switch } from "@/components/ui/switch";
import { t } from "@/i18n";
import { formatList, formatMm, formatNumber } from "@/lib/format";
import { cn } from "@/lib/utils";
import { asAppError } from "../slicer/api";
import { errorMessage } from "../slicer/errors";
import { useSlicer } from "../slicer/SlicerContext";
import { severalFilaments } from "../slicer/state";
import { clampSize, closeMaker, loadTaste, MAKER_COLORS, MAKER_FONTS, MAKER_KINDS, MAKER_SIZES, MAX_NAME, MAX_NAMES, namesIn, optionsFor, saveTaste, screenFont, sizeOf, type MakerColor, type MakerTaste, type PieceColors } from "./makerModel";
import { PiecePicture } from "./PiecePicture";
import { PieceView } from "./PieceView";
import { usePiece } from "./usePiece";

const COLORS = Object.entries(MAKER_COLORS) as [MakerColor, string][];
const LABEL = "text-sm font-medium";

export default function Maker() {
  const { state, actions } = useSlicer();
  const m = t.maker;
  const [taste, setTaste] = useState<MakerTaste>(loadTaste);
  const [text, setText] = useState("");
  const [several, setSeveral] = useState(false);
  const [second, setSecond] = useState("");
  const [shown, setShown] = useState(0);
  const [busy, setBusy] = useState<"print" | "place" | null>(null);
  const field = useRef<HTMLInputElement & HTMLTextAreaElement>(null);
  const change = (patch: Partial<MakerTaste>) => setTaste((now) => ({ ...now, ...patch }));
  useEffect(() => saveTaste(taste), [taste]);
  // Radix puts the focus on the first button; here people come to type.
  useEffect(() => {
    const id = requestAnimationFrame(() => field.current?.focus());
    return () => cancelAnimationFrame(id);
  }, [several]);

  const names = namesIn(text, several);
  const at = Math.min(shown, Math.max(0, names.length - 1));
  const size = sizeOf(taste);
  const resize = (value: number) => change({ sizes: { ...taste.sizes, [taste.kind]: clampSize(taste.kind, value) } });
  const { piece, error } = usePiece(optionsFor(taste, names[at] ?? m.example, second));
  const { min, max } = MAKER_SIZES[taste.kind];
  const two = taste.colors.base !== taste.colors.letters;
  const byHand = two && state.setup !== null && (state.manualSwap || !severalFilaments(state));
  const tooMany = names.length > MAX_NAMES;

  const make = async (how: "print" | "place") => {
    setBusy(how);
    try {
      const done = await actions.addPieces(
        names.map((name) => optionsFor(taste, name, second)),
        taste.colors,
        how === "print",
      );
      if (done) closeMaker();
    } catch (err) {
      toast.error(errorMessage(asAppError(err)));
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="grid min-h-0 flex-1 grid-cols-[minmax(0,1fr)_372px]">
      <section className="flex min-h-0 flex-col bg-foreground/[0.035] dark:bg-foreground/[0.11]">
        <div role="radiogroup" aria-label={m.piece} className="grid shrink-0 grid-cols-7 gap-1 p-3">
          {MAKER_KINDS.map((kind) => (
            <button
              key={kind}
              type="button"
              role="radio"
              aria-checked={taste.kind === kind}
              onClick={() => change({ kind })}
              className={cn(
                "flex min-w-0 flex-col items-center gap-1 rounded-2xl px-1 pt-2 pb-2 text-center outline-none transition-[background-color,transform] duration-150 focus-visible:outline-2 focus-visible:outline-ring active:scale-[0.97]",
                taste.kind === kind ? "bg-popover shadow-card" : "text-muted-foreground hover:bg-foreground/[0.05] hover:text-foreground",
              )}
            >
              <PiecePicture kind={kind} colors={taste.colors} font={taste.font} className="h-12 w-full" />
              <span className="text-xs leading-tight font-medium text-balance break-keep">{m.kinds[kind]}</span>
            </button>
          ))}
        </div>

        <div className="relative min-h-0 flex-1">
          <PieceView piece={piece} colors={taste.colors} label={m.preview(m.kinds[taste.kind], names[at] ?? m.example)} />
          <div aria-live="polite" className="pointer-events-none absolute inset-x-4 bottom-4 flex flex-col items-center gap-2">
            {error && <Note>{errorMessage(error)}</Note>}
            {piece && !error && piece.missing.length > 0 && <Note>{m.missing(formatList(piece.missing))}</Note>}
            {piece?.thin && !error && (
              <Note>
                {size < max ? m.thin : m.thinAtMost}
                {size < max && (
                  <Button size="sm" variant="secondary" className="pointer-events-auto" onClick={() => resize(size * 1.25)}>
                    {m.bigger}
                  </Button>
                )}
              </Note>
            )}
          </div>
          {names.length > 1 && (
            <div className="absolute top-2 left-1/2 flex -translate-x-1/2 items-center gap-1 rounded-full bg-popover p-1 text-sm shadow-card">
              <Button variant="ghost" size="icon-sm" aria-label={m.previous} disabled={at === 0} onClick={() => setShown(at - 1)}>
                <ChevronLeft />
              </Button>
              <span className="min-w-14 text-center tabular-nums">{m.showing(at + 1, names.length)}</span>
              <Button variant="ghost" size="icon-sm" aria-label={m.next} disabled={at === names.length - 1} onClick={() => setShown(at + 1)}>
                <ChevronRight />
              </Button>
            </div>
          )}
        </div>

        <div className="flex h-16 shrink-0 items-center gap-4 px-6">
          <span className={LABEL}>{m.size}</span>
          <Slider thumbLabel={m.size} min={min} max={max} step={1} value={[size]} onValueChange={([v]) => resize(v!)} className="min-w-0 flex-1" />
          <span className="min-w-32 text-right text-sm text-muted-foreground tabular-nums">{piece ? m.measures(...(piece.size.map((v) => formatNumber(v, 0)) as [string, string, string])) : formatMm(size)}</span>
        </div>
      </section>

      <section className="flex min-h-0 flex-col">
        <DialogHeader>
          <DialogTitle>{m.title}</DialogTitle>
          <DialogDescription>{m.description}</DialogDescription>
        </DialogHeader>

        <DialogBody className="flex flex-col gap-5">
          <div className="flex flex-col gap-1.5">
            <div className="flex items-center justify-between gap-3">
              <label htmlFor="maker-name" className={LABEL}>
                {several ? m.names : m.name}
              </label>
              <label className="flex items-center gap-2.5 text-sm text-muted-foreground">
                {m.several}
                <Switch checked={several} onCheckedChange={setSeveral} />
              </label>
            </div>
            {several ? (
              <textarea
                id="maker-name"
                ref={field}
                className={`${inputClass} h-28 resize-none py-2 leading-relaxed`}
                value={text}
                placeholder={m.namesExample}
                onChange={(e) => {
                  setText(e.target.value);
                  // The piece shown is the one of the line being typed.
                  setShown(Math.max(0, namesIn(e.target.value.slice(0, e.target.selectionStart), true).length - 1));
                }}
              />
            ) : (
              <Input id="maker-name" ref={field} className="h-11 text-base" value={text} maxLength={MAX_NAME} placeholder={m.example} onChange={(e) => setText(e.target.value)} />
            )}
            {tooMany && <p className="text-sm text-destructive">{m.tooMany(MAX_NAMES)}</p>}
          </div>

          <label className="flex flex-col gap-1.5">
            <span className={LABEL}>{several ? m.secondForAll : m.second}</span>
            <Input value={second} maxLength={MAX_NAME} placeholder={m.secondExamples[taste.kind]} onChange={(e) => setSecond(e.target.value)} />
          </label>

          <Fonts taste={taste} sample={names[at] ?? m.example} onFont={(font) => change({ font })} />

          <Colors colors={taste.colors} onColors={(colors) => change({ colors })} note={byHand ? m.swapNote : null} />

          {taste.kind === "doorSign" && (
            <label className="flex items-center justify-between gap-3">
              <span className="min-w-0">
                <span className={cn(LABEL, "block")}>{m.holes}</span>
                <span className="block text-sm text-muted-foreground">{m.holesHint}</span>
              </span>
              <Switch checked={taste.holes} onCheckedChange={(holes) => change({ holes })} />
            </label>
          )}
          {(taste.kind === "deskSign" || taste.kind === "trophy") && <p className="text-sm text-muted-foreground">{m.feetNote}</p>}
          {taste.kind === "secret" && <p className="text-sm text-muted-foreground">{m.secretNote}</p>}
          {taste.kind === "cakeTopper" && <p className="text-sm text-muted-foreground">{m.foodNote}</p>}
        </DialogBody>

        <DialogFooter className="flex-wrap">
          <Button variant="ghost" disabled={names.length === 0 || tooMany || busy !== null} onClick={() => void make("place")}>
            {m.place}
          </Button>
          <Button className="px-5" disabled={names.length === 0 || tooMany || busy !== null} onClick={() => void make("print")}>
            {names.length > 1 ? m.printMany(names.length) : m.print}
          </Button>
        </DialogFooter>
      </section>
    </div>
  );
}

function Note({ children }: { children: React.ReactNode }) {
  return <p className="flex max-w-[54ch] items-center gap-3 rounded-2xl bg-popover px-4 py-2.5 text-sm text-pretty shadow-card">{children}</p>;
}

function Fonts({ taste, sample, onFont }: { taste: MakerTaste; sample: string; onFont: (font: MakerTaste["font"]) => void }) {
  return (
    <div className="flex flex-col gap-1.5">
      <span className={LABEL}>{t.maker.font}</span>
      <div role="radiogroup" aria-label={t.maker.font} className="grid grid-cols-2 gap-1.5">
        {MAKER_FONTS.map((font) => (
          <button
            key={font}
            type="button"
            role="radio"
            aria-checked={taste.font === font}
            aria-label={font}
            onClick={() => onFont(font)}
            className={cn(
              "h-9.5 min-w-0 rounded-xl border px-3 text-lg leading-none outline-none transition-[background-color,border-color] duration-150 focus-visible:outline-2 focus-visible:outline-ring",
              taste.font === font ? "border-primary bg-primary/12" : "border-transparent bg-foreground/[0.05] hover:bg-foreground/[0.09]",
            )}
            style={{ fontFamily: screenFont(font) }}
          >
            <span className="block truncate py-1">{sample}</span>
          </button>
        ))}
      </div>
    </div>
  );
}

/** One palette for both colours: first which part, then its colour. */
function Colors({ colors, onColors, note }: { colors: PieceColors; onColors: (colors: PieceColors) => void; note: string | null }) {
  const m = t.maker;
  const [part, setPart] = useState<keyof PieceColors>("base");
  const now = colors[part];
  const custom = !COLORS.some(([, hex]) => hex === now);
  const swatch = "relative size-6 rounded-full ring-1 ring-foreground/15 ring-inset outline-none transition-transform duration-150 hover:scale-110 focus-visible:outline-2 focus-visible:outline-offset-3 focus-visible:outline-ring focus-within:outline-2 focus-within:outline-offset-3 focus-within:outline-ring";
  const chosen = "outline-2 outline-offset-2 outline-primary";
  return (
    <div className="flex flex-col gap-1.5">
      <span className={LABEL}>{m.colors}</span>
      <div role="radiogroup" aria-label={m.colors} className="grid grid-cols-2 gap-1.5">
        {(["base", "letters"] as const).map((p) => (
          <button
            key={p}
            type="button"
            role="radio"
            aria-checked={part === p}
            onClick={() => setPart(p)}
            className={cn(
              "flex h-10 min-w-0 items-center gap-2.5 rounded-xl border px-2.5 text-sm outline-none transition-[background-color,border-color] duration-150 focus-visible:outline-2 focus-visible:outline-ring",
              part === p ? "border-primary bg-primary/12" : "border-transparent bg-foreground/[0.05] hover:bg-foreground/[0.09]",
            )}
          >
            <span className="size-5 shrink-0 rounded-full ring-1 ring-foreground/15 ring-inset" style={{ background: colors[p] }} />
            <span className="truncate">{m.parts[p]}</span>
          </button>
        ))}
      </div>
      <div role="radiogroup" aria-label={m.parts[part]} className="flex items-center justify-between px-1 py-1">
        {COLORS.map(([name, hex]) => (
          <button
            key={name}
            type="button"
            role="radio"
            aria-checked={now === hex}
            aria-label={m.colorNames[name]}
            title={m.colorNames[name]}
            onClick={() => onColors({ ...colors, [part]: hex })}
            className={cn(swatch, now === hex && chosen)}
            style={{ background: hex }}
          />
        ))}
        <label
          title={m.otherColor}
          className={cn(swatch, custom && chosen)}
          style={{ background: custom ? now : "conic-gradient(from 90deg, #d22f27, #f6c21c, #2f9e44, #1f5fd0, #7a3fc4, #e8589a, #d22f27)" }}
        >
          <input type="color" aria-label={m.otherColor} value={now} onChange={(e) => onColors({ ...colors, [part]: e.target.value })} className="absolute inset-0 size-full cursor-default opacity-0" />
        </label>
      </div>
      {note && <p className="text-sm text-pretty text-muted-foreground">{note}</p>}
    </div>
  );
}
