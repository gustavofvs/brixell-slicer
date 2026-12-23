import { RefreshCw } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { InlineLoader } from "@/components/ui/LoadingIndicator";
import { t } from "@/i18n/pt-BR";
import { orientMatrix } from "../geometry";
import { meshCache } from "../meshCache";
import { lookedAt, partsFrom, partsOf } from "../painting/parts";
import { colorIn, viewOf, type PartView } from "../painting/picture";
import { ideasFor, paintIdea, palette, slotAt, type Idea, type Subject } from "../painting/suggest";
import { topologyOf } from "../painting/topology";
import { wholeMesh, type Painting } from "../painting/usePainting";
import type { PlateObject } from "../state";
import { useSlicer } from "../SlicerContext";

const WIDTH = 256;
const HEIGHT = 200;

/** Brix looks at the part and at the filaments on hand and shows ways to paint it, each one a click away. */
export function PaintIdeas({ object, painting }: { object: PlateObject; painting: Painting }) {
  const { state } = useSlicer();
  const { layer, options, copies, commit } = painting;
  const p = t.paint.ideas;
  const [turn, setTurn] = useState(0);
  // An idea may give the part another filament: the suggestions keep starting from the first one.
  const [own] = useState(object.filament);
  const [seen, setSeen] = useState<{ subject: Subject; view: PartView } | "failed" | null>(null);
  const [applying, setApplying] = useState<number | null>(null);

  const { id, report, placement, footprint } = object;
  useEffect(() => {
    let here = true;
    void (async () => {
      const full = await wholeMesh(id);
      const mesh = lookedAt(meshCache.getLight(id) ?? full, full);
      const [topology, parts] = [await topologyOf(mesh), await partsOf(mesh)];
      const orient = orientMatrix(report, placement);
      const view = viewOf(mesh, orient, footprint.lift, WIDTH, HEIGHT);
      if (here) setSeen({ subject: { mesh, topology, parts, orient, lift: footprint.lift, height: footprint.height, layer }, view });
    })().catch(() => here && setSeen("failed"));
    return () => {
      here = false;
    };
  }, [id, report, placement, footprint, layer]);

  const { filaments } = state.setup!;
  const spools = useMemo(() => state.slots.map((s, i) => ({ slot: i + 1, color: s.color, material: filaments.find((f) => f.name === s.filament)?.material ?? "" })), [state.slots, filaments]);
  const colors = useMemo(() => palette(spools, own), [spools, own]);
  const ideas = useMemo(() => (seen && seen !== "failed" ? ideasFor(seen.subject, colors, turn) : []), [seen, colors, turn]);
  const mixed = spools.some((s) => s.material !== spools[own - 1]?.material);
  const cheapest = Math.min(...ideas.map((i) => i.swaps));

  const apply = async (idea: Idea, index: number) => {
    if (!seen || seen === "failed") return;
    setApplying(index);
    try {
      const mesh = await wholeMesh(id);
      const parts = idea.fill.by === "shape" ? await partsFrom(seen.subject.mesh, mesh) : null;
      const paint = paintIdea(idea, mesh, parts, object.paint, seen.subject.orient, seen.subject.lift, layer);
      commit([id, ...(options.together ? copies : [])].map((x) => ({ id: x, paint, filament: idea.base })));
    } catch {
      toast.error(t.paint.lookFailed);
    } finally {
      setApplying(null);
    }
  };

  if (seen === "failed") return <p className="text-xs text-muted-foreground">{t.paint.lookFailed}</p>;
  if (!seen)
    return (
      <div className="flex justify-center py-8">
        <InlineLoader size="sm" label={t.paint.looking} />
      </div>
    );
  if (ideas.length === 0) return <p className="text-xs text-muted-foreground">{p.none}</p>;
  return (
    <>
      <p className="text-xs text-pretty text-muted-foreground">
        {p.about} {mixed && p.material}
      </p>
      <ul className="grid grid-cols-2 gap-2">
        {ideas.map((idea, i) => (
          <li key={`${turn}-${idea.kind}`}>
            <button
              type="button"
              disabled={applying !== null}
              onClick={() => void apply(idea, i)}
              className="flex h-full w-full flex-col gap-1.5 rounded-2xl bg-foreground/5 p-2 text-left outline-none transition-[background-color,transform] duration-150 hover:bg-foreground/10 focus-visible:outline-2 focus-visible:outline-ring active:scale-[0.97] disabled:opacity-60"
            >
              <Picture idea={idea} subject={seen.subject} view={seen.view} slotColors={options.slotColors} />
              <span className="text-xs leading-tight font-medium">{p.kinds[idea.kind]}</span>
              <span className="mt-auto flex items-center gap-1 text-[11px] text-muted-foreground">
                {idea.slots.map((s) => (
                  <span key={s} className="size-2.5 rounded-full" style={{ background: options.slotColors[s - 1] }} />
                ))}
                <span className="ml-auto tabular-nums">{idea.swaps === cheapest && ideas.length > 1 ? p.cheapest : p.swaps(idea.swaps)}</span>
              </span>
            </button>
          </li>
        ))}
      </ul>
      <Button variant="ghost" size="sm" onClick={() => setTurn((n) => n + 1)}>
        <RefreshCw />
        {p.other}
      </Button>
    </>
  );
}

function Picture({ idea, subject, view, slotColors }: { idea: Idea; subject: Subject; view: PartView; slotColors: string[] }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const ctx = canvas.current?.getContext("2d");
    if (!ctx) return;
    const rgb = slotColors.map((c) => {
      const n = parseInt(c.slice(1, 7), 16);
      return [(n >> 16) & 255, (n >> 8) & 255, n & 255] as const;
    });
    const dots = colorIn(view, (tri, z) => rgb[slotAt(idea, subject.parts, tri, z) - 1] ?? [204, 204, 204]);
    ctx.putImageData(new ImageData(dots, view.width, view.height), 0, 0);
  }, [idea, subject, view, slotColors]);
  return <canvas ref={canvas} width={view.width} height={view.height} aria-hidden="true" className="w-full" />;
}
