import {
  ArrowDownToLine,
  Box,
  BoxSelect,
  Boxes,
  Compass,
  Copy,
  Eraser,
  FileOutput,
  FilePlus2,
  FolderOpen,
  GraduationCap,
  House,
  Layers,
  Layers2,
  LayoutGrid,
  Loader2,
  Maximize,
  Monitor,
  Moon,
  MousePointer2,
  Move,
  PanelRight,
  Printer,
  Puzzle,
  Redo2,
  Rotate3d,
  Save,
  SaveAll,
  Scissors,
  Scaling,
  Settings,
  Sparkles,
  Square,
  SquareArrowDown,
  Sun,
  Trash2,
  Undo2,
  Wand2,
  type LucideIcon,
  UserRound,
  SlidersHorizontal,
  Minus,
  Shapes,
  Plus,
  Users,
} from "lucide-react";
import { Dialog as DialogPrimitive } from "radix-ui";
import { useEffect, useMemo, useRef, useState } from "react";
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from "@/components/ui/command";
import { DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { Kbd } from "@/components/ui/kbd";
import { t } from "@/i18n/pt-BR";
import { modKeyLabel } from "@/lib/platform";
import { inDesktopApp } from "@/lib/tauri";
import { useTheme } from "@/lib/theme";
import { useAccounts } from "../../accounts/AccountsContext";
import { startLesson } from "../../welcome/lesson";
import { hubApi } from "../../hub/api";
import { DEFAULT_FILTERS, useHub } from "../../hub/HubContext";
import type { CatalogSummary } from "../../hub/types";
import { pluginHost } from "../../plugins/runtime/host";
import type { Installed } from "../../plugins/types";
import { usePlugins } from "../../plugins/usePlugins";
import { asAppError } from "../api";
import { errorMessage } from "../errors";
import { toast } from "sonner";
import { allSlices } from "../state";
import { formatPreparePerfectSummary } from "../preparePerfect";
import { openGuide } from "../guide/ask";
import { useSlicer } from "../SlicerContext";
import { splitWithToast } from "./splitWithToast";
import { saveWithToast } from "./saveWithToast";
import { PRIMITIVES } from "../types";
import { useShell } from "./ShellContext";

interface LauncherAction {
  id: string;
  group: keyof typeof t.launcher.groups;
  /** One of many: listed only once something is typed. */
  onSearch?: boolean;
  label: string;
  icon: LucideIcon;
  keys?: string;
  /** Extra words that should find it (cmdk fuzzy matches these too). */
  keywords?: string[];
  disabled?: boolean;
  run: () => void;
}

/** "Câmera" is found by "camera". */
const fold = (s: string) => s.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase();

const NONE: Installed[] = [];
const RECENT_KEY = "brixell.launcher.recent";
const MAX_RECENT = 5;

function loadRecent(): string[] {
  try {
    const list = JSON.parse(localStorage.getItem(RECENT_KEY) ?? "[]");
    return Array.isArray(list) ? list.filter((x): x is string => typeof x === "string") : [];
  } catch {
    return [];
  }
}

function remember(id: string) {
  const next = [id, ...loadRecent().filter((x) => x !== id)].slice(0, MAX_RECENT);
  try {
    localStorage.setItem(RECENT_KEY, JSON.stringify(next));
  } catch {
    // Storage full or blocked: recents are only a convenience.
  }
}

/** Every action the app can do, described once for the launcher. */
function useActions(): LauncherAction[] {
  const { state, dispatch, actions, printers } = useSlicer();
  const shell = useShell();
  const theme = useTheme();
  const accounts = useAccounts();
  const plugins = usePlugins().plugins ?? NONE;
  const mod = modKeyLabel();
  const ready = state.setup !== null;
  const has = state.objects.length > 0;
  const any = state.selection.length > 0;
  const selected = state.objects.find((o) => o.id === state.selectedId);
  const plateCount = state.plates.length;
  const anySliced = allSlices(state).some((sl) => sl.status === "done" && !sl.stale);
  const plateIndex = state.plate;
  const sliced = state.slice.status === "done";
  const toPrepare = () => state.view === "home" && dispatch({ type: "setView", view: "prepare" });

  return useMemo(() => {
    const list: LauncherAction[] = [
      {
        id: "open",
        group: "file",
        label: t.launcher.openFile,
        icon: FolderOpen,
        keys: `${mod}O`,
        keywords: ["stl", "3mf", "obj", "amf", "svg", "step", "stp", "importar"],
        disabled: !ready,
        run: () => void actions.openFiles().then(toPrepare),
      },
      {
        id: "saveProject",
        group: "file",
        label: t.launcher.saveProject,
        icon: Save,
        keys: `${mod}S`,
        keywords: ["3mf", "guardar", "projeto"],
        disabled: !has,
        run: () => void saveWithToast(actions.saveProject),
      },
      {
        id: "exportPlate",
        group: "file",
        label: t.launcher.exportPlate,
        icon: FileOutput,
        keywords: ["stl", "3mf", "exportar", "malha"],
        disabled: !has,
        run: () => void saveWithToast(actions.exportPlate, t.launcher.plateExported),
      },
      {
        id: "saveProjectAs",
        group: "file",
        label: t.launcher.saveProjectAs,
        icon: SaveAll,
        keys: `${mod}⇧S`,
        keywords: ["3mf", "guardar", "copia"],
        disabled: !has,
        run: () => void saveWithToast(() => actions.saveProject(true)),
      },
      {
        id: "new",
        group: "file",
        label: t.launcher.newProject,
        icon: FilePlus2,
        keys: `${mod}N`,
        keywords: ["fechar", "projeto", "limpar", "vazio", "aba", "tab"],
        disabled: !ready,
        run: actions.newProject,
      },
      {
        id: "export",
        group: "file",
        label: t.slice.export,
        icon: SquareArrowDown,
        keywords: ["gcode", "salvar"],
        disabled: !sliced,
        run: () => void actions.saveGcode(),
      },
      {
        id: "slice",
        group: "slice",
        label: t.slice.button,
        icon: Layers2,
        keys: `${mod}R`,
        keywords: ["fatiar", "gcode"],
        disabled: !ready || !has || state.slice.status === "slicing",
        run: () => void actions.slice(),
      },
      ...PRIMITIVES.map<LauncherAction>((kind) => ({
        id: `shape:${kind}`,
        group: "shapes",
        label: t.launcher.addShape(t.shapes[kind] ?? kind),
        icon: Box,
        keywords: ["forma", "primitiva"],
        disabled: !ready,
        run: () => {
          void actions.addPrimitive(kind);
          toPrepare();
        },
      })),
      {
        id: "undo",
        group: "plate",
        label: t.toolbar.undo,
        icon: Undo2,
        keys: `${mod}Z`,
        keywords: ["voltar", "ctrl z"],
        disabled: state.history.past.length === 0,
        run: actions.undo,
      },
      {
        id: "redo",
        group: "plate",
        label: t.toolbar.redo,
        icon: Redo2,
        keys: `${mod}⇧Z`,
        keywords: ["refazer"],
        disabled: state.history.future.length === 0,
        run: actions.redo,
      },
      {
        id: "arrange",
        group: "plate",
        label: t.toolbar.arrange,
        icon: LayoutGrid,
        keys: "A",
        keywords: ["organizar", "auto"],
        disabled: !has,
        run: () => actions.arrangeAll(),
      },
      {
        id: "guide",
        group: "plate",
        label: t.guide.open,
        icon: Wand2,
        keywords: ["brix", "perguntas", "qualidade", "rápido", "bonito", "configurar", "automático", "imprimir"],
        disabled: !has || state.slice.status === "slicing",
        run: () => {
          dispatch({ type: "setView", view: "prepare" });
          openGuide();
        },
      },
      {
        id: "preparePerfect",
        group: "plate",
        label: t.toolbar.preparePerfect,
        icon: Sparkles,
        keywords: ["otimizar", "perfeito", "organizar", "orientar", "suporte", "tudo", "preparar"],
        disabled: !has,
        run: () => {
          void actions.preparePerfect().then((report) => {
            if (report) toast.success(formatPreparePerfectSummary(report));
          });
        },
      },
      {
        id: "autoOrient",
        group: "plate",
        label: t.toolbar.autoOrient,
        icon: Wand2,
        keywords: ["orientar", "deitar", "rotacionar", "auto"],
        disabled: !any,
        run: () => actions.autoOrient(),
      },
      {
        id: "selectAll",
        group: "plate",
        label: t.toolbar.selectAll,
        icon: BoxSelect,
        keys: `${mod}A`,
        keywords: ["tudo", "todas"],
        disabled: !has,
        run: () => dispatch({ type: "selectAll" }),
      },
      {
        id: "duplicate",
        group: "plate",
        label: t.toolbar.duplicate,
        icon: Copy,
        keys: `${mod}D`,
        disabled: !any,
        run: () => void actions.duplicateMany(),
      },
      {
        id: "split",
        group: "plate",
        label: t.split.run,
        icon: Shapes,
        keywords: ["dividir", "separar", "partes", "objetos", "soltas"],
        disabled: !selected,
        run: () => selected && void splitWithToast(selected, actions.split),
      },
      {
        id: "instance:add",
        group: "plate",
        label: t.toolbar.addInstance,
        icon: Plus,
        keys: "+",
        keywords: ["instância", "cópia", "mais"],
        disabled: !any,
        run: () => void actions.duplicateMany(),
      },
      {
        id: "instance:remove",
        group: "plate",
        label: t.toolbar.removeInstance,
        icon: Minus,
        keys: "−",
        keywords: ["instância", "cópia", "menos"],
        disabled: !any,
        run: actions.removeInstance,
      },
      {
        id: "remove",
        group: "plate",
        label: t.toolbar.remove,
        icon: Trash2,
        keys: "⌫",
        disabled: !any,
        run: actions.removeSelected,
      },
      {
        id: "clear",
        group: "plate",
        label: t.launcher.clear,
        icon: Eraser,
        disabled: !has,
        run: actions.clearPlate,
      },
      ...(
        [
          ["select", t.toolbar.select, MousePointer2, "V"],
          ["move", t.toolbar.move, Move, "M"],
          ["rotate", t.toolbar.rotate, Rotate3d, "R"],
          ["scale", t.toolbar.scale, Scaling, "S"],
          ["layFace", t.toolbar.layFace, ArrowDownToLine, "F"],
          ["cut", t.toolbar.cut, Scissors, "C"],
        ] as const
      ).map<LauncherAction>(([tool, label, icon, keys]) => ({
        id: `tool:${tool}`,
        group: "tools",
        label,
        icon,
        keys,
        disabled: !ready,
        run: () => {
          dispatch({ type: "setTool", tool });
          toPrepare();
        },
      })),
      ...(
        [
          ["iso", t.view.iso, Boxes, "0"],
          ["top", t.view.top, Square, "1"],
          ["front", t.view.front, Box, "3"],
          ["fit", t.view.fit, Maximize, "Z"],
        ] as const
      ).map<LauncherAction>(([kind, label, icon, keys]) => ({
        id: `view:${kind}`,
        group: "view",
        label,
        icon,
        keys,
        keywords: ["câmera", "camera"],
        disabled: state.view === "home" || state.view === "hub" || state.view === "community" || state.view === "plugins" || state.view === "printer",
        run: () => shell.requestView(kind),
      })),
      {
        id: "go:home",
        group: "go",
        label: t.nav.home,
        icon: House,
        run: () => dispatch({ type: "setView", view: "home" }),
      },
      {
        id: "go:hub",
        group: "go",
        label: t.nav.hub,
        icon: Compass,
        keywords: ["modelos", "thingiverse", "catalogo", "biblioteca"],
        run: () => dispatch({ type: "setView", view: "hub" }),
      },
      {
        id: "go:community",
        group: "go",
        label: t.nav.community,
        icon: Users,
        keywords: ["comunidade", "configuracoes", "perfis", "compartilhar", "publicar"],
        run: () => dispatch({ type: "setView", view: "community" }),
      },
      {
        id: "go:plugins",
        group: "go",
        label: t.nav.plugins,
        icon: Puzzle,
        keywords: ["plugin", "extensao", "extensões", "integração", "jeito de imprimir", "instalar"],
        run: () => dispatch({ type: "setView", view: "plugins" }),
      },
      ...plugins.flatMap((p) =>
        p.enabled
          ? [
              ...p.manifest.contributes.commands.map<LauncherAction>((c) => ({
                id: `plugin:${p.manifest.id}:${c.id}`,
                group: "plugins",
                label: c.title,
                icon: Puzzle,
                keywords: [p.manifest.name, "plugin"],
                run: () => void pluginHost.runCommand(p.manifest.id, c.id, state.selectedId ?? undefined),
              })),
              ...p.manifest.contributes.panels.map<LauncherAction>((c) => ({
                id: `plugin:${p.manifest.id}:panel:${c.id}`,
                group: "plugins",
                label: c.title,
                icon: PanelRight,
                keywords: [p.manifest.name, "plugin", "painel"],
                run: () => void pluginHost.openPanel(p.manifest.id, c.id),
              })),
              ...p.manifest.contributes.printModes.map<LauncherAction>((m) => {
                const on = p.modes.includes(m.id);
                return {
                  id: `plugin:${p.manifest.id}:mode:${m.id}`,
                  group: "plugins",
                  label: t.plugins.launcherMode(m.name, on),
                  icon: Layers,
                  keywords: [p.manifest.name, "plugin", "modo", "jeito", "imprimir"],
                  run: () => void pluginHost.setMode(p.manifest.id, m.id, !on).catch((e: unknown) => toast.error(errorMessage(asAppError(e)))),
                };
              }),
            ]
          : [],
      ),
      {
        id: "go:prepare",
        group: "go",
        label: t.nav.prepare,
        icon: Box,
        run: () => dispatch({ type: "setView", view: "prepare" }),
      },
      {
        id: "go:preview",
        group: "go",
        label: t.nav.preview,
        icon: Layers,
        disabled: !sliced,
        run: () => dispatch({ type: "setView", view: "preview" }),
      },
      {
        id: "go:printer",
        group: "go",
        label: t.nav.printer,
        icon: Printer,
        keywords: ["painel", "bancada", "kobra", "ace", "camera", "secagem", "temperatura", "nuvem"],
        run: () => dispatch({ type: "setView", view: "printer" }),
      },
      {
        id: "settings",
        group: "go",
        label: t.launcher.settings,
        icon: Settings,
        keys: `${mod},`,
        keywords: ["preferências", "custos"],
        run: () => shell.openSettings(),
      },
      {
        id: "lesson",
        group: "go",
        label: t.lesson.replay,
        icon: GraduationCap,
        keywords: ["tutorial", "ajuda", "aprender", "introdução", "boas-vindas"],
        run: startLesson,
      },
      {
        id: "accounts",
        group: "go",
        label: t.accounts.title,
        icon: UserRound,
        keywords: ["login", "entrar", "conta", "anycubic", "bambu", "nuvem"],
        run: () => accounts.setOpen(true),
      },
      ...(
        [
          ["system", t.theme.system, Monitor],
          ["light", t.theme.light, Sun],
          ["dark", t.theme.dark, Moon],
        ] as const
      ).map<LauncherAction>(([pref, name, icon]) => ({
        id: `theme:${pref}`,
        group: "theme",
        label: t.launcher.themeTo(name),
        icon,
        keywords: ["aparência", "cor", "modo"],
        disabled: theme.preference === pref,
        run: () => theme.setPreference(pref),
      })),
      ...printers
        .filter((p) => p.name !== state.setup?.machine.name)
        .map<LauncherAction>((p) => ({
          id: `printer:${p.name}`,
          onSearch: true,
          group: "printer",
          label: t.launcher.printer(p.name),
          icon: Printer,
          keywords: [p.name],
          run: () => void actions.choosePrinter(p.name),
        })),
      {
        id: "profiles:machine",
        group: "printer",
        label: t.profiles.editPrinter,
        icon: SlidersHorizontal,
        keywords: ["perfil", "perfis", "impressora", "mesa", "bico", "gcode", "editar"],
        disabled: !state.setup,
        run: () => state.setup && shell.openProfiles({ kind: "machine", name: state.setup.machine.name }),
      },
      {
        id: "profiles:filament",
        group: "printer",
        label: t.profiles.editFilament,
        icon: SlidersHorizontal,
        keywords: ["perfil", "perfis", "filamento", "temperatura", "fluxo", "editar"],
        disabled: !state.setup,
        run: () => state.slots[0] && shell.openProfiles({ kind: "filament", name: state.slots[0].filament, slot: 0 }),
      },
      {
        id: "sliceAll",
        group: "slice",
        label: t.plates.sliceAll,
        icon: Layers,
        keywords: ["fatiar", "placas", "todas", "gcode"],
        disabled: !ready || plateCount < 2 || state.slice.status === "slicing",
        run: () => void actions.sliceAll(),
      },
      {
        id: "exportAll",
        group: "slice",
        label: t.plates.exportAllLong,
        icon: SquareArrowDown,
        keywords: ["exportar", "salvar", "gcode", "placas", "todas"],
        disabled: !anySliced,
        run: () => void saveWithToast(actions.saveAllGcode, t.plates.exportedAll),
      },
      {
        id: "addPlate",
        group: "plate",
        label: t.plates.add,
        icon: Square,
        keywords: ["placa", "mesa", "nova"],
        disabled: !ready,
        run: () => dispatch({ type: "addPlate" }),
      },
      ...Array.from({ length: plateCount + 1 }, (_, i) => i)
        .filter((i) => i !== plateIndex)
        .map<LauncherAction>((i) => ({
          id: `moveToPlate:${i}`,
          group: "plate",
          label: i === plateCount ? t.plates.moveToNew : t.plates.moveTo(i + 1),
          icon: Square,
          keywords: ["placa", "mover"],
          disabled: !any,
          run: () => dispatch({ type: "moveToPlate", ids: state.selection, plate: i }),
        })),
    ];
    return list;
    // toPrepare only reads state.view, already a dependency.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    state.view,
    state.setup,
    state.slice.status,
    state.selection,
    plateCount,
    plateIndex,
    has,
    any,
    sliced,
    ready,
    actions,
    dispatch,
    shell,
    theme,
    printers,
    mod,
    accounts,
    plugins,
    state.selectedId,
  ]);
}

/** Cmd/Ctrl+K: find and run anything in the app with the keyboard. */
export function Launcher({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  return (
    <DialogPrimitive.Root open={open} onOpenChange={onOpenChange}>
      <DialogContent showClose={false} className="top-[14vh] w-[min(640px,calc(100vw-3rem))] translate-y-0" aria-describedby="launcher-hint">
        <DialogTitle className="sr-only">{t.launcher.open}</DialogTitle>
        <DialogDescription id="launcher-hint" className="sr-only">
          {t.launcher.placeholder}
        </DialogDescription>
        {open && <LauncherBody onDone={() => onOpenChange(false)} />}
      </DialogContent>
    </DialogPrimitive.Root>
  );
}

function LauncherBody({ onDone }: { onDone: () => void }) {
  const all = useActions();
  const { dispatch } = useSlicer();
  const { tokenStatus, library, openModel, quickImportThing } = useHub();
  const [recent] = useState(loadRecent);
  const [query, setQuery] = useState("");
  const [remoteState, setRemoteState] = useState<{ query: string; items: CatalogSummary[]; loading: boolean }>({
    query: "",
    items: [],
    loading: false,
  });
  const shiftHeld = useRef(false);
  const remoteSeq = useRef(0);
  const desktop = inDesktopApp();

  const trimmed = query.trim();

  useEffect(() => {
    if (!desktop || !tokenStatus.configured || trimmed.length < 2) return;
    const seq = ++remoteSeq.current;
    const timer = window.setTimeout(() => {
      setRemoteState((prev) => ({ query: trimmed, items: prev.query === trimmed ? prev.items : [], loading: true }));
      hubApi
        .search({ term: trimmed, page: 1, perPage: 5, filters: DEFAULT_FILTERS })
        .then((res) => {
          if (seq === remoteSeq.current) {
            setRemoteState({ query: trimmed, items: res.items, loading: false });
          }
        })
        .catch(() => {
          if (seq === remoteSeq.current) {
            setRemoteState({ query: trimmed, items: [], loading: false });
          }
        });
    }, 280);
    return () => clearTimeout(timer);
  }, [desktop, tokenStatus.configured, trimmed]);

  const localMatches = useMemo(() => {
    if (trimmed.length < 2) return [];
    const words = trimmed.toLowerCase().split(/\s+/).filter(Boolean);
    return library.savedThings
      .filter((s) => {
        const hay = `${s.summary.title} ${s.summary.creator} ${s.summary.id}`.toLowerCase();
        return words.every((w) => hay.includes(w));
      })
      .slice(0, 4)
      .map((s) => s.summary);
  }, [library.savedThings, trimmed]);

  const remoteMatches = useMemo(() => {
    if (trimmed.length < 2 || remoteState.query !== trimmed) return [];
    const localIds = new Set(localMatches.map((m) => m.id));
    return remoteState.items.filter((m) => !localIds.has(m.id));
  }, [trimmed, remoteState, localMatches]);

  const byId = new Map(all.map((a) => [a.id, a]));
  const recentActions = recent.map((id) => byId.get(id)).filter((a): a is LauncherAction => a !== undefined && !a.disabled);
  const groups = Object.keys(t.launcher.groups) as (keyof typeof t.launcher.groups)[];

  const run = (a: LauncherAction) => {
    remember(a.id);
    onDone();
    // Let the dialog start closing before heavy work (opening a file dialog, slicing).
    window.setTimeout(a.run, 0);
  };

  const selectModel = (model: CatalogSummary) => {
    const directImport = shiftHeld.current;
    onDone();
    window.setTimeout(() => {
      if (directImport) {
        void quickImportThing(model);
      } else {
        dispatch({ type: "setView", view: "hub" });
        void openModel(model.id);
      }
    }, 0);
  };

  const item = (a: LauncherAction, prefix = "") => (
    <CommandItem key={prefix + a.id} value={prefix + a.id} keywords={[a.label, ...(a.keywords ?? [])]} disabled={a.disabled} onSelect={() => run(a)}>
      <a.icon />
      <span className="flex-1 truncate">{a.label}</span>
      {a.keys && <Kbd>{a.keys}</Kbd>}
    </CommandItem>
  );

  const modelItem = (model: CatalogSummary, prefix: string) => (
    <CommandItem
      key={`${prefix}:${model.id}`}
      value={`${prefix}:${model.id}:${model.title}`}
      keywords={[model.title, model.creator, String(model.id), trimmed]}
      onSelect={() => selectModel(model)}
    >
      <Compass />
      <span className="flex-1 truncate">{model.title}</span>
      <span className="text-xs text-muted-foreground tabular-nums">{model.creator}</span>
    </CommandItem>
  );

  return (
    <Command
      loop
      onKeyDown={(e) => {
        shiftHeld.current = e.shiftKey;
      }}
      filter={(value, search, keywords) => {
        // The hub already matched these. The lowest score keeps them below the rest.
        if (value.startsWith("remote:")) return 0.01;
        // Match on the visible label and keywords, not the internal id.
        const label = fold(keywords?.[0] ?? "");
        const hay = fold((keywords ?? []).join(" "));
        const words = fold(search).split(/\s+/).filter(Boolean);
        if (words.every((w) => label.includes(w))) return 1;
        if (words.every((w) => hay.includes(w))) return 0.8;
        // Fuzzy fallback: the letters appear in order in the label. Over all the
        // keywords almost anything would match.
        let i = 0;
        const s = words.join("");
        for (const ch of label) if (ch === s[i]) i++;
        return i === s.length ? 0.1 : 0;
      }}
    >
      <CommandInput placeholder={t.launcher.placeholder} value={query} onValueChange={setQuery} />
      <CommandList>
        <CommandEmpty>{t.launcher.empty}</CommandEmpty>
        {query === "" && recentActions.length > 0 && <CommandGroup heading={t.launcher.recent}>{recentActions.map((a) => item(a, "recent:"))}</CommandGroup>}
        {localMatches.length > 0 && (
          <CommandGroup heading={t.hub.launcherLocalGroup}>{localMatches.map((m) => modelItem(m, "local"))}</CommandGroup>
        )}
        {groups.map((g) => {
          const items = all.filter((a) => a.group === g && (!a.onSearch || trimmed !== ""));
          if (items.length === 0) return null;
          return (
            <CommandGroup key={g} heading={t.launcher.groups[g]}>
              {items.map((a) => item(a))}
            </CommandGroup>
          );
        })}
        {/* They arrive after the rest, so they go last: above, they would push what is being clicked. */}
        {(remoteMatches.length > 0 || (remoteState.loading && remoteState.query === trimmed)) && (
          <CommandGroup
            heading={
              <span className="inline-flex items-center gap-1.5">
                {t.hub.launcherGroup}
                {remoteState.loading && <Loader2 className="size-3 animate-spin text-primary" />}
              </span>
            }
          >
            {remoteMatches.map((m) => modelItem(m, "remote"))}
          </CommandGroup>
        )}
      </CommandList>
      <div className="flex h-10 items-center gap-4 border-t border-border px-4 text-xs text-muted-foreground">
        <span className="flex items-center gap-1.5">
          <Kbd>↑</Kbd>
          <Kbd>↓</Kbd>
          {t.launcher.footerMove}
        </span>
        <span className="flex items-center gap-1.5">
          <Kbd>↵</Kbd>
          {t.launcher.footerRun}
        </span>
        <span className="flex items-center gap-1.5">
          <Kbd>esc</Kbd>
          {t.launcher.footerClose}
        </span>
        {(localMatches.length > 0 || remoteMatches.length > 0) && (
          <span className="ml-auto truncate text-2xs">{t.hub.launcherHint}</span>
        )}
      </div>
    </Command>
  );
}
