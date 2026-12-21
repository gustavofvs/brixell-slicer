import {
  BookmarkPlus,
  ChevronRight,
  CircleSlash,
  Gauge,
  Grid2X2,
  Layers,
  Layers3,
  Palette,
  Search,
  Shield,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
  Wrench,
} from "lucide-react";
import { LayoutGroup, motion } from "motion/react";
import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { Input } from "@/components/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { RadioCard, RadioDot, RadioGroup } from "@/components/ui/radio-group";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { t } from "@/i18n/pt-BR";
import { groupLabels, sectionLabels, settingTexts, strengthLabels } from "@/i18n/settings.pt-BR";
import { formatNumber } from "@/lib/format";
import { APPLE_SPRING, tabPanelTransition } from "@/lib/motion";
import { cn } from "@/lib/utils";
import { api, asAppError } from "../../api";
import { errorMessage } from "../../errors";
import { ADHESION_CHOICES, isHighQuality, matchChoice, qualityLevels, SUPPORT_CHOICES, type Choice } from "../../simple";
import { useSlicer } from "../../SlicerContext";
import { currentStrength, effectiveValues } from "../../state";
import type { SettingDef, SettingGroup, SettingValue } from "../../types";
import { Section } from "./Section";
import { SettingRow } from "./SettingRow";

export function ProcessSection() {
  const { state, dispatch } = useSlicer();
  if (!state.setup) return null;
  const advanced = state.level === "advanced";
  return (
    <Section
      title={t.sidebar.process}
      icon={Layers3}
      className="border-b-0"
      aside={
        <label className="flex items-center gap-2 text-xs text-muted-foreground">
          {t.sidebar.advancedSwitch}
          <Switch checked={advanced} onCheckedChange={(on) => dispatch({ type: "setLevel", level: on ? "advanced" : "simple" })} />
        </label>
      }
    >
      <motion.div key={advanced ? "advanced" : "simple"} {...tabPanelTransition}>
        {advanced ? <AdvancedProcess /> : <SimpleProcess />}
      </motion.div>
    </Section>
  );
}

function Heading({ children }: { children: React.ReactNode }) {
  return <h3 className="text-xs font-medium text-muted-foreground">{children}</h3>;
}

const CHOICE_ICONS: Record<string, typeof Shield> = {
  none: CircleSlash,
  auto: Sparkles,
  everywhere: Layers,
  brim: Shield,
  raft: Layers3,
};

function SimpleProcess() {
  const { state, dispatch } = useSlicer();
  const setup = state.setup!;
  const values = effectiveValues(state);
  const levels = qualityLevels(setup.processes);
  const current = levels.findIndex((l) => l.process.name === state.process);
  const strength = currentStrength(values, setup.strengths);
  const apply = (values: Record<string, SettingValue>) => dispatch({ type: "setOverrides", values });

  const layerMm = current >= 0 ? levels[current]!.process.layerHeight : Number(values.layer_height ?? 0.2);
  const wallLoops = values.wall_loops ?? 2;
  const infillPct = values.sparse_infill_density ?? 15;

  return (
    <div className="flex flex-col gap-5 pt-1">
      {/* Read-only Live Recipe Summary bar (zero textboxes) */}
      <dl className="grid grid-cols-3 divide-x divide-border/80 rounded-lg border border-border/80 bg-muted/25 py-1.5 text-center dark:bg-white/[0.02]">
        <div className="px-1.5">
          <dt className="text-[10px] text-muted-foreground">Camada</dt>
          <dd className="font-num text-xs text-foreground">{formatNumber(Number.isFinite(layerMm) ? layerMm : 0.2, 2)} mm</dd>
        </div>
        <div className="px-1.5">
          <dt className="text-[10px] text-muted-foreground">Paredes</dt>
          <dd className="font-num text-xs text-foreground">{String(wallLoops)}×</dd>
        </div>
        <div className="px-1.5">
          <dt className="text-[10px] text-muted-foreground">Miolo</dt>
          <dd className="font-num text-xs text-foreground">{String(infillPct)}%</dd>
        </div>
      </dl>

      <div className="flex flex-col gap-2">
        <Heading>{t.simple.quality}</Heading>
        <LayoutGroup id="quality-segment">
          <RadioGroup
            aria-label={t.simple.quality}
            value={current >= 0 ? levels[current]!.process.name : ""}
            onValueChange={(process) => dispatch({ type: "setProcess", process })}
            className="grid-cols-3 gap-0.5 rounded-lg border border-border/70 bg-muted/45 p-0.5 dark:bg-white/[0.025]"
          >
            {levels.map(({ level, process }, i) => (
              <RadioCard
                key={level}
                value={process.name}
                className="items-center gap-1 rounded-[6px] border-transparent bg-transparent px-1 py-1.5 dark:bg-transparent hover:border-transparent hover:bg-accent/50 dark:hover:bg-white/[0.04] data-[state=checked]:border-transparent data-[state=checked]:bg-transparent dark:data-[state=checked]:border-transparent dark:data-[state=checked]:bg-transparent"
              >
                {current === i && (
                  <motion.span
                    layoutId="quality-active-pill"
                    aria-hidden="true"
                    transition={APPLE_SPRING}
                    style={{ willChange: "transform" }}
                    className="pointer-events-none absolute inset-0 rounded-[6px] border border-border-strong/70 bg-card shadow-xs dark:border-white/[0.12] dark:bg-white/[0.09]"
                  />
                )}
                <span className="relative z-10 flex flex-col items-center gap-1">
                  <LayerGlyph lines={i + 2} />
                  <span className="text-xs font-medium">{t.simple.qualityLevels[level]?.label}</span>
                  <span className="font-num text-[10px] text-muted-foreground">{formatNumber(process.layerHeight, 2)} mm</span>
                </span>
              </RadioCard>
            ))}
          </RadioGroup>
        </LayoutGroup>
        <p className="text-xs text-pretty text-muted-foreground">
          {current >= 0
            ? `${t.simple.qualityLevels[levels[current]!.level]?.detail} ${formatNumber(levels[current]!.process.layerHeight, 2)} mm por camada.`
            : t.simple.qualityHint}
        </p>
      </div>

      {setup.strengths.length > 0 && (
        <div className="flex flex-col gap-2">
          <Heading>{t.simple.strength}</Heading>
          <RadioGroup
            aria-label={t.simple.strength}
            value={strength ?? ""}
            onValueChange={(id) => {
              const s = setup.strengths.find((x) => x.id === id);
              if (s) apply(s.values);
            }}
            className="grid-cols-2"
          >
            {setup.strengths.map((s, i) => {
              const walls = s.values.wall_loops;
              const infill = s.values.sparse_infill_density;
              return (
                <RadioCard key={s.id} value={s.id} className="gap-1">
                  <span className="flex items-center justify-between gap-2">
                    <span className="text-xs font-medium text-foreground/90 group-data-[state=checked]/radio:text-foreground">
                      {strengthLabels[s.id].label}
                    </span>
                    <RadioDot />
                  </span>
                  <span aria-hidden="true" className="my-1 flex gap-0.5">
                    {setup.strengths.map((_, j) => (
                      <span
                        key={j}
                        className={cn(
                          "h-[3px] flex-1 rounded-full transition-colors",
                          j <= i ? "bg-foreground/30 group-data-[state=checked]/radio:bg-foreground/75" : "bg-foreground/10",
                        )}
                      />
                    ))}
                  </span>
                  {(walls !== undefined || infill !== undefined) && (
                    <span className="font-num text-[11px] font-medium text-muted-foreground group-data-[state=checked]/radio:text-foreground/85">
                      {walls !== undefined ? `${String(walls)} paredes` : ""}
                      {walls !== undefined && infill !== undefined ? " · " : ""}
                      {infill !== undefined ? `${String(infill)}%` : ""}
                    </span>
                  )}
                  <span className="text-[11px] leading-snug text-muted-foreground/85">{strengthLabels[s.id].detail}</span>
                </RadioCard>
              );
            })}
          </RadioGroup>
          {strength === null && <p className="text-xs text-warning">{t.simple.custom}</p>}
        </div>
      )}

      <ChoiceGroup title={t.simple.support} choices={SUPPORT_CHOICES} texts={t.simple.supportOptions} values={values} onPick={apply} />
      <ChoiceGroup title={t.simple.adhesion} choices={ADHESION_CHOICES} texts={t.simple.adhesionOptions} values={values} onPick={apply} />
    </div>
  );
}

function ChoiceGroup({
  title,
  choices,
  texts,
  values,
  onPick,
}: {
  title: string;
  choices: Choice[];
  texts: Record<string, { label: string; detail: string }>;
  values: Record<string, SettingValue>;
  onPick: (values: Record<string, SettingValue>) => void;
}) {
  const picked = matchChoice(values, choices);
  return (
    <div className="flex flex-col gap-2">
      <Heading>{title}</Heading>
      <RadioGroup
        aria-label={title}
        value={picked ?? ""}
        onValueChange={(id) => {
          const c = choices.find((x) => x.id === id);
          if (c) onPick(c.values);
        }}
        className="gap-1"
      >
        {choices.map((c) => {
          const Icon = CHOICE_ICONS[c.id] ?? ShieldCheck;
          return (
            <RadioCard key={c.id} value={c.id} className="flex-row items-center gap-2.5 px-2.5 py-2">
              <Icon
                aria-hidden="true"
                className="size-3.5 shrink-0 text-muted-foreground/75 transition-colors group-data-[state=checked]/radio:text-foreground"
              />
              <span className="flex min-w-0 flex-1 flex-col">
                <span className="text-xs font-medium text-foreground/90 group-data-[state=checked]/radio:text-foreground">
                  {texts[c.id]?.label ?? c.id}
                </span>
                <span className="text-[11px] leading-snug text-muted-foreground/85">{texts[c.id]?.detail ?? ""}</span>
              </span>
              <RadioDot />
            </RadioCard>
          );
        })}
      </RadioGroup>
      {picked === null && <p className="text-xs text-warning">{t.simple.custom}</p>}
    </div>
  );
}

function LayerGlyph({ lines }: { lines: number }) {
  const gap = 14 / lines;
  return (
    <svg width="18" height="16" viewBox="0 0 18 16" aria-hidden="true" className="text-muted-foreground group-data-[state=checked]/radio:text-foreground">
      {Array.from({ length: lines }, (_, i) => (
        <rect key={i} x="1" y={1 + i * gap} width="16" height={Math.max(0.8, gap - 1)} rx="0.6" fill="currentColor" opacity={0.5 + i / (2 * lines)} />
      ))}
    </svg>
  );
}

const GROUPS = Object.keys(groupLabels) as SettingGroup[];

const GROUP_ICONS: Record<SettingGroup, typeof Sparkles> = {
  quality: Sparkles,
  strength: Grid2X2,
  speed: Gauge,
  support: Shield,
  adhesion: ShieldCheck,
  multiColor: Palette,
  special: Wrench,
};

function AdvancedProcess() {
  const { state, dispatch } = useSlicer();
  const setup = state.setup!;
  const groups = GROUPS.filter((g) => (g !== "multiColor" || setup.machine.multiMaterial) && setup.settings.some((s) => s.group === g));
  const [tab, setTab] = useState<SettingGroup>(groups[0] ?? "quality");
  const values = effectiveValues(state);
  const preset = setup.processes.find((p) => p.name === state.process);
  const processes = [...setup.processes].sort((a, b) => b.layerHeight - a.layerHeight);
  const isModified = (id: string) => id in state.overrides && preset?.values[id] !== state.overrides[id];
  const changed = Object.keys(state.overrides).filter(isModified).length;
  const [query, setQuery] = useState("");
  const found = searchSettings(setup.settings, query);
  const row = (def: SettingDef) => (
    <SettingRow
      key={def.id}
      def={def}
      value={values[def.id]}
      modified={isModified(def.id)}
      onChange={(value) => dispatch({ type: "setOverride", id: def.id, value })}
      onReset={() => dispatch({ type: "clearOverride", id: def.id })}
    />
  );

  return (
    <div className="flex flex-col gap-3 pt-1">
      <div className="flex flex-col gap-1.5">
        <span id="preset-label" className="text-xs text-muted-foreground">
          {t.sidebar.preset}
        </span>
        <Select value={state.process} onValueChange={(process) => dispatch({ type: "setProcess", process })}>
          <SelectTrigger aria-labelledby="preset-label" className="rounded-xl">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {processes.map((p) => (
              <SelectItem key={p.name} value={p.name}>
                {p.user ? p.name : `${formatNumber(p.layerHeight, 2)} mm · ${isHighQuality(p) ? "Alta qualidade" : "Padrão"}`}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <div className="flex min-h-6 items-center justify-between gap-2">
          <span className="text-xs text-primary">{changed > 0 && `${changed} ${changed === 1 ? "ajuste alterado" : "ajustes alterados"}`}</span>
          {changed > 0 && <SavePreset />}
        </div>
      </div>

      <div className="relative">
        <Search aria-hidden="true" className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" />
        <Input
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder={t.sidebar.searchSettings}
          aria-label={t.sidebar.searchSettings}
          className="h-8 rounded-full pl-8 text-xs"
        />
      </div>

      {query.trim() ? (
        <div className="overflow-hidden rounded-xl border border-border bg-card/65 divide-y divide-border">
          {found.length === 0 && <p className="px-3 py-3 text-xs text-muted-foreground">{t.sidebar.noSettingFound}</p>}
          {found.map((def) => (
            <div key={def.id}>
              <p className="bg-muted/35 px-3 pt-1.5 text-[10px] font-semibold tracking-wide text-muted-foreground uppercase">
                {groupLabels[def.group]} · {sectionLabels[def.section] ?? ""}
              </p>
              {row(def)}
            </div>
          ))}
        </div>
      ) : (
        <Tabs value={tab} onValueChange={(v) => setTab(v as SettingGroup)}>
          <TabsList variant="line" aria-label={t.sidebar.process} className="flex w-full justify-start gap-2.5 overflow-x-auto pb-0.5 [scrollbar-width:none]">
            {groups.map((g) => {
              const Icon = GROUP_ICONS[g] ?? SlidersHorizontal;
              const groupHasChange = setup.settings.some((s) => s.group === g && isModified(s.id));
              return (
                <TabsTrigger key={g} value={g} className="relative inline-flex shrink-0 items-center gap-1 text-xs">
                  <Icon aria-hidden="true" className="size-3.5" />
                  <span>{groupLabels[g]}</span>
                  {groupHasChange && <span aria-hidden="true" className="size-1.5 rounded-full bg-primary" />}
                </TabsTrigger>
              );
            })}
          </TabsList>
          {groups.map((g) => (
            <TabsContent key={g} value={g} className="flex flex-col gap-2.5 pt-2.5 outline-none">
              {sectionsOf(setup.settings.filter((s) => s.group === g)).map(([section, defs]) => {
                const modCount = defs.filter((d) => isModified(d.id)).length;
                return (
                  <Collapsible
                    key={section || "default"}
                    defaultOpen
                    className="overflow-hidden rounded-xl border border-border bg-card/65"
                  >
                    {section && (
                      <CollapsibleTrigger className="group flex h-8 w-full items-center gap-1.5 border-b border-border/60 bg-muted/35 px-2.5 text-left transition-colors outline-none hover:bg-muted/60 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring">
                        <ChevronRight className="size-3 shrink-0 text-muted-foreground transition-transform duration-150 group-data-[state=open]:rotate-90" />
                        <span className="min-w-0 flex-1 truncate text-[11px] font-semibold tracking-wide text-muted-foreground uppercase">
                          {sectionLabels[section] ?? section}
                        </span>
                        {modCount > 0 && (
                          <span className="rounded-full bg-primary/14 px-1.5 py-px font-num text-[10px] leading-none text-primary">
                            {modCount}
                          </span>
                        )}
                      </CollapsibleTrigger>
                    )}
                    <CollapsibleContent>
                      <div className="flex flex-col divide-y divide-border/70">{defs.map(row)}</div>
                    </CollapsibleContent>
                  </Collapsible>
                );
              })}
            </TabsContent>
          ))}
        </Tabs>
      )}
    </div>
  );
}

/** Settings in display order, grouped by sub-heading (first appearance wins the order). */
export function sectionsOf(defs: SettingDef[]): [string, SettingDef[]][] {
  const out = new Map<string, SettingDef[]>();
  for (const d of defs) {
    const list = out.get(d.section) ?? [];
    list.push(d);
    out.set(d.section, list);
  }
  return [...out];
}

/** Lowercase, without accents, so "aceleracao" finds "Aceleração". */
function fold(s: string): string {
  return s.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase();
}

/** Settings whose name, explanation or Orca id contain every word typed. */
export function searchSettings(defs: SettingDef[], query: string): SettingDef[] {
  const words = fold(query).split(/\s+/).filter(Boolean);
  if (words.length === 0) return [];
  return defs.filter((d) => {
    const text = settingTexts[d.id];
    const hay = fold(`${text?.label ?? ""} ${text?.what ?? ""} ${d.id.replace(/_/g, " ")} ${sectionLabels[d.section] ?? ""}`);
    return words.every((w) => hay.includes(w));
  });
}

/** Keeps the current settings as the user's own preset, to reuse in other projects. */
function SavePreset() {
  const { state, actions, dispatch } = useSlicer();
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const save = async () => {
    setBusy(true);
    try {
      const saved = await api.saveUserProfile("process", state.process, name, state.overrides);
      await actions.profilesChanged();
      dispatch({ type: "setProcess", process: saved.name });
      toast.success(t.profiles.presetSaved(saved.name));
      setOpen(false);
    } catch (err) {
      toast.error(errorMessage(asAppError(err)));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Popover
      open={open}
      onOpenChange={(o) => {
        setOpen(o);
        if (o) setName(t.profiles.defaultName(state.process));
      }}
    >
      <PopoverTrigger asChild>
        <Button variant="ghost" size="xs">
          <BookmarkPlus />
          {t.profiles.savePreset}
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="flex w-72 flex-col gap-2 p-3">
        <p className="text-xs leading-snug text-muted-foreground">{t.profiles.savePresetHint}</p>
        <Input
          autoFocus
          aria-label={t.profiles.saveAsHint}
          value={name}
          onChange={(e) => setName(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && name.trim()) void save();
          }}
        />
        <Button size="sm" className="self-end" disabled={busy || !name.trim()} onClick={() => void save()}>
          {t.profiles.save}
        </Button>
      </PopoverContent>
    </Popover>
  );
}
