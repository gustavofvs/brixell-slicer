import { useLens } from "@/components/glass/useLens";
import { ArrowDownToLine, Assemble, BrimEars, Loader2, Paintbrush, Copy, Ruler, Scissors, Sparkles, LayoutGrid, MousePointer2, Move, Plus, Redo2, Rotate3d, Scaling, Trash2, Undo2, Wand2 } from "@/components/icons";
import { Toolbar as ToolbarPrimitive } from "radix-ui";
import { useState } from "react";
import { toast } from "sonner";
import { Hint } from "@/components/ui/tooltip";
import { t } from "@/i18n";
import { modKeyLabel } from "@/lib/platform";
import { cn } from "@/lib/utils";
import { formatPreparePerfectSummary } from "../preparePerfect";
import { useSlicer } from "../SlicerContext";
import type { Tool } from "../state";
import { ShapeMenu } from "./ShapeMenu";

const TOOLS: { tool: keyof typeof t.toolbar & Tool; key: string; Icon: typeof Move }[] = [
  { tool: "select", key: "V", Icon: MousePointer2 },
  { tool: "move", key: "M", Icon: Move },
  { tool: "rotate", key: "R", Icon: Rotate3d },
  { tool: "scale", key: "S", Icon: Scaling },
  {
    tool: "layFace",
    key: "F",
    Icon: ArrowDownToLine,
  },
  { tool: "cut", key: "C", Icon: Scissors },
  { tool: "measure", key: "U", Icon: Ruler },
  { tool: "assemble", key: "Y", Icon: Assemble },
  { tool: "paint", key: "P", Icon: Paintbrush },
  { tool: "brimEars", key: "E", Icon: BrimEars },
];

const item =
  "flex size-9 max-[1199px]:size-8 items-center justify-center rounded-full text-muted-foreground outline-none transition-[color,background-color,transform] duration-150 ease-out-soft " +
  "hover:bg-accent hover:text-foreground active:scale-90 focus-visible:outline-2 focus-visible:outline-ring disabled:pointer-events-none disabled:opacity-35 " +
  // The tooltip around a tool takes its data-state, so the chosen one is known by aria-checked.
  "aria-checked:bg-foreground aria-checked:text-background [&_svg]:size-[18px]";

/**
 * Floating glass toolbar over the plate, in the same order as Anycubic Slicer
 * Next and Orca: add, arrange, the transform tools, duplicate, delete.
 * Radix Toolbar gives arrow-key navigation between the buttons.
 */
export function CanvasToolbar({ onText }: { onText?: () => void } = {}) {
  const { state, dispatch, actions } = useSlicer();
  const [optimizing, setOptimizing] = useState(false);
  const has = state.objects.length > 0;
  const any = state.selection.length > 0;
  const mod = modKeyLabel();
  const lens = useLens();

  const runPreparePerfect = async () => {
    setOptimizing(true);
    try {
      const report = await actions.preparePerfect();
      if (report) {
        toast.success(formatPreparePerfectSummary(report), {
          action: {
            label: t.toolbar.undo,
            onClick: actions.undo,
          },
        });
      }
    } finally {
      setOptimizing(false);
    }
  };

  return (
    <ToolbarPrimitive.Root
      ref={lens}
      aria-label={t.toolbar.region}
      className="glass pointer-events-auto absolute top-3 left-3 z-20 flex items-center gap-0.5 rounded-full p-1"
    >
      <ShapeMenu onPick={(kind) => void actions.addPrimitive(kind)} onOpenFile={() => void actions.openFiles()} onText={onText}>
        <ToolbarPrimitive.Button className="flex h-9 items-center gap-1.5 rounded-full bg-foreground px-4 max-[1199px]:px-3 text-sm font-medium text-background outline-none transition-[background-color,transform] duration-150 hover:bg-foreground/88 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring active:scale-95">
          <Plus className="size-4" />
          {t.toolbar.add}
        </ToolbarPrimitive.Button>
      </ShapeMenu>
      <Divider />
      <Hint label={t.toolbar.undo} keys={`${mod}Z`}>
        <ToolbarPrimitive.Button aria-label={t.toolbar.undo} disabled={state.history.past.length === 0} onClick={actions.undo} className={item}>
          <Undo2 />
        </ToolbarPrimitive.Button>
      </Hint>
      <Hint label={t.toolbar.redo} keys={`${mod}⇧Z`}>
        <ToolbarPrimitive.Button aria-label={t.toolbar.redo} disabled={state.history.future.length === 0} onClick={actions.redo} className={item}>
          <Redo2 />
        </ToolbarPrimitive.Button>
      </Hint>
      <Divider />
      <Hint label={t.toolbar.arrangeHint} keys="A">
        <ToolbarPrimitive.Button aria-label={t.toolbar.arrange} disabled={!has} onClick={() => actions.arrangeAll()} className={item}>
          <LayoutGrid />
        </ToolbarPrimitive.Button>
      </Hint>
      <Hint label={t.toolbar.autoOrientHint}>
        <ToolbarPrimitive.Button
          aria-label={t.toolbar.autoOrient}
          disabled={!has}
          onClick={() => toast.success(t.assistant.toasts.oriented(actions.autoOrient()))}
          className={item}
        >
          <Wand2 />
        </ToolbarPrimitive.Button>
      </Hint>
      <Hint label={t.toolbar.preparePerfectHint}>
        <ToolbarPrimitive.Button
          aria-label={t.toolbar.preparePerfect}
          disabled={!has || optimizing}
          onClick={() => void runPreparePerfect()}
          className="flex h-9 items-center gap-1.5 rounded-full border border-border-strong/80 bg-transparent px-3 text-xs font-medium whitespace-nowrap text-foreground outline-none transition-[color,border-color,background-color,transform] duration-150 ease-out-soft hover:border-foreground/30 hover:bg-accent/60 active:scale-95 focus-visible:outline-2 focus-visible:outline-ring disabled:pointer-events-none disabled:opacity-35"
        >
          {optimizing && <Loader2 className="size-3.5 animate-spin" />}
          {/* In the smallest window the words would push the last tools off the screen. */}
          {!optimizing && <Sparkles aria-hidden className="size-4 min-[1320px]:hidden" />}
          <span className="max-[1319px]:hidden">{optimizing ? t.toolbar.preparingPerfect : t.toolbar.preparePerfect}</span>
        </ToolbarPrimitive.Button>
      </Hint>
      <Divider />
      <ToolbarPrimitive.ToggleGroup
        type="single"
        value={state.tool}
        onValueChange={(tool) => tool && dispatch({ type: "setTool", tool: tool as Tool })}
        aria-label={t.toolbar.move}
        className="flex items-center gap-0.5"
      >
        {TOOLS.map(({ tool, key, Icon }) => (
          <Hint
            key={tool}
            label={
              tool === "layFace"
                ? t.toolbar.layFaceHint
                : tool === "select"
                  ? t.toolbar.selectHint
                  : tool === "cut"
                    ? t.toolbar.cutHint
                    : tool === "measure"
                      ? t.toolbar.measureHint
                      : tool === "assemble"
                        ? t.toolbar.assembleHint
                        : tool === "paint"
                          ? t.toolbar.paintHint
                          : tool === "brimEars"
                            ? t.toolbar.brimEarsHint
                            : t.toolbar[tool]
            }
            keys={key}
          >
            <ToolbarPrimitive.ToggleItem value={tool} aria-label={t.toolbar[tool]} className={item}>
              <Icon />
            </ToolbarPrimitive.ToggleItem>
          </Hint>
        ))}
      </ToolbarPrimitive.ToggleGroup>
      <Divider />
      <Hint label={t.toolbar.duplicate} keys={`${mod}D`}>
        <ToolbarPrimitive.Button aria-label={t.toolbar.duplicate} disabled={!any} onClick={() => void actions.duplicateMany()} className={item}>
          <Copy />
        </ToolbarPrimitive.Button>
      </Hint>
      <Hint label={t.toolbar.remove} keys="⌫">
        <ToolbarPrimitive.Button aria-label={t.toolbar.remove} disabled={!any} onClick={actions.removeSelected} className={cn(item, "hover:text-destructive")}>
          <Trash2 />
        </ToolbarPrimitive.Button>
      </Hint>
    </ToolbarPrimitive.Root>
  );
}

function Divider() {
  return <ToolbarPrimitive.Separator className="mx-1 h-5 w-px bg-border-strong" />;
}
