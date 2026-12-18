import { t } from "../../../i18n/pt-BR";
import { modKeyLabel } from "../../../lib/platform";
import { useSlicer } from "../SlicerContext";
import type { Tool } from "../state";
import { ArrangeIcon, CopyIcon, CursorIcon, FolderIcon, LayFaceIcon, MoveIcon, PlusIcon, RotateIcon, ScaleIcon, TrashIcon } from "./icons";
import { ShapeMenu } from "./ShapeMenu";

const TOOLS: { tool: Tool; label: string; key: string; icon: React.ReactNode }[] = [
  { tool: "select", label: t.toolbar.select, key: "V", icon: <CursorIcon size={17} /> },
  { tool: "move", label: t.toolbar.move, key: "M", icon: <MoveIcon size={17} /> },
  { tool: "rotate", label: t.toolbar.rotate, key: "R", icon: <RotateIcon size={17} /> },
  { tool: "scale", label: t.toolbar.scale, key: "S", icon: <ScaleIcon size={17} /> },
  { tool: "layFace", label: t.toolbar.layFace, key: "F", icon: <LayFaceIcon size={17} /> },
];

/** Floating toolbar over the plate, in the same order as Orca's. */
export function CanvasToolbar() {
  const { state, dispatch, actions } = useSlicer();
  const has = state.objects.length > 0;
  const sel = state.selectedId;
  const mod = modKeyLabel();

  return (
    <div className="glass pointer-events-auto absolute top-3 left-1/2 z-20 flex -translate-x-1/2 items-center gap-0.5 rounded-2xl p-1">
      <ShapeMenu
        onPick={(kind) => void actions.addPrimitive(kind)}
        extra={
          <button type="button" role="menuitem" className="btn btn-ghost w-full justify-start" onClick={() => void actions.openFiles()}>
            <FolderIcon size={16} />
            {t.toolbar.addFile}
            <span className="kbd ml-auto">{mod}O</span>
          </button>
        }
        trigger={({ toggle, open }) => (
          <button type="button" onClick={toggle} aria-expanded={open} className="btn btn-primary h-8 rounded-xl px-2.5">
            <PlusIcon size={16} />
            {t.toolbar.add}
          </button>
        )}
      />
      <Divider />
      <ToolButton label={t.toolbar.arrange} hint={`${t.toolbar.arrangeHint} (A)`} disabled={!has} onClick={actions.arrangeAll}>
        <ArrangeIcon size={17} />
      </ToolButton>
      <Divider />
      {TOOLS.map(({ tool, label, key, icon }) => (
        <ToolButton
          key={tool}
          label={label}
          hint={`${tool === "layFace" ? t.toolbar.layFaceHint : label} (${key})`}
          pressed={state.tool === tool}
          onClick={() => dispatch({ type: "setTool", tool })}
        >
          {icon}
        </ToolButton>
      ))}
      <Divider />
      <ToolButton label={t.toolbar.duplicate} hint={`${t.toolbar.duplicate} (${mod}D)`} disabled={sel === null} onClick={() => sel !== null && void actions.duplicate(sel)}>
        <CopyIcon size={17} />
      </ToolButton>
      <ToolButton label={t.toolbar.remove} hint={`${t.toolbar.remove} (Delete)`} disabled={sel === null} onClick={() => sel !== null && actions.remove(sel)}>
        <TrashIcon size={17} />
      </ToolButton>
    </div>
  );
}

function Divider() {
  return <span aria-hidden="true" className="mx-1 h-5 w-px bg-white/10" />;
}

function ToolButton({
  label,
  hint,
  pressed,
  disabled,
  onClick,
  children,
}: {
  label: string;
  hint: string;
  pressed?: boolean;
  disabled?: boolean;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      aria-pressed={pressed}
      title={hint}
      disabled={disabled}
      onClick={onClick}
      className="flex size-8 items-center justify-center rounded-xl text-muted transition-[color,background-color,transform] duration-150 hover:bg-white/8 hover:text-fg active:scale-90 disabled:opacity-35 aria-pressed:bg-accent/25 aria-pressed:text-fg"
    >
      {children}
    </button>
  );
}
