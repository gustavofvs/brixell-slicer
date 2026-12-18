import { Layers3 } from "lucide-react";
import { useState } from "react";
import { RadioCard, RadioDot, RadioGroup } from "@/components/ui/radio-group";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { t } from "@/i18n/pt-BR";
import { groupLabels, strengthLabels } from "@/i18n/settings.pt-BR";
import { formatNumber } from "@/lib/format";
import { cn } from "@/lib/utils";
import { isHighQuality, matchChoice, qualityLevels, ADHESION_CHOICES, SUPPORT_CHOICES, type Choice } from "../../simple";
import { useSlicer } from "../../SlicerContext";
import { currentStrength, effectiveValues } from "../../state";
import type { SettingGroup, SettingValue } from "../../types";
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
      {advanced ? <AdvancedProcess /> : <SimpleProcess />}
    </Section>
  );
}

function Heading({ children }: { children: React.ReactNode }) {
  return <h3 className="text-xs font-medium text-muted-foreground">{children}</h3>;
}

function SimpleProcess() {
  const { state, dispatch } = useSlicer();
  const setup = state.setup!;
  const values = effectiveValues(state);
  const levels = qualityLevels(setup.processes);
  const current = levels.findIndex((l) => l.process.name === state.process);
  const strength = currentStrength(values, setup.strengths);
  const apply = (values: Record<string, SettingValue>) => dispatch({ type: "setOverrides", values });

  return (
    <div className="flex flex-col gap-5 pt-1">
      <div className="flex flex-col gap-2">
        <Heading>{t.simple.quality}</Heading>
        <RadioGroup
          aria-label={t.simple.quality}
          value={current >= 0 ? levels[current]!.process.name : ""}
          onValueChange={(process) => dispatch({ type: "setProcess", process })}
          className="grid-cols-3 gap-1 rounded-xl bg-muted p-1"
        >
          {levels.map(({ level, process }, i) => (
            <RadioCard
              key={level}
              value={process.name}
              className="items-center gap-1 rounded-lg border-transparent bg-transparent px-1 py-1.5 shadow-none dark:bg-transparent data-[state=checked]:bg-card data-[state=checked]:shadow-card dark:data-[state=checked]:bg-accent"
            >
              <LayerGlyph lines={i + 2} />
              <span className="text-xs font-medium">{t.simple.qualityLevels[level]?.label}</span>
            </RadioCard>
          ))}
        </RadioGroup>
        <p className="text-xs text-pretty text-muted-foreground">
          {current >= 0 ? `${t.simple.qualityLevels[levels[current]!.level]?.detail} ${formatNumber(levels[current]!.process.layerHeight, 2)} mm por camada.` : t.simple.qualityHint}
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
            {setup.strengths.map((s, i) => (
              <RadioCard key={s.id} value={s.id}>
                <span className="flex items-center justify-between gap-2">
                  <span className="text-sm font-medium">{strengthLabels[s.id].label}</span>
                  <RadioDot />
                </span>
                <span aria-hidden="true" className="my-1 flex gap-0.5">
                  {setup.strengths.map((_, j) => (
                    <span key={j} className={cn("h-1 flex-1 rounded-full", j <= i ? "bg-success" : "bg-foreground/10")} />
                  ))}
                </span>
                <span className="text-xs leading-snug text-muted-foreground">{strengthLabels[s.id].detail}</span>
              </RadioCard>
            ))}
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
      >
        {choices.map((c) => (
          <RadioCard key={c.id} value={c.id} className="flex-row items-center gap-3">
            <RadioDot />
            <span className="flex min-w-0 flex-col">
              <span className="text-sm font-medium">{texts[c.id]?.label ?? c.id}</span>
              <span className="text-xs leading-snug text-muted-foreground">{texts[c.id]?.detail ?? ""}</span>
            </span>
          </RadioCard>
        ))}
      </RadioGroup>
      {picked === null && <p className="text-xs text-warning">{t.simple.custom}</p>}
    </div>
  );
}

function LayerGlyph({ lines }: { lines: number }) {
  const gap = 14 / lines;
  return (
    <svg width="18" height="16" viewBox="0 0 18 16" aria-hidden="true" className="text-muted-foreground group-data-[state=checked]/radio:text-primary">
      {Array.from({ length: lines }, (_, i) => (
        <rect key={i} x="1" y={1 + i * gap} width="16" height={Math.max(0.8, gap - 1)} rx="0.6" fill="currentColor" opacity={0.5 + i / (2 * lines)} />
      ))}
    </svg>
  );
}

const GROUPS = Object.keys(groupLabels) as SettingGroup[];

function AdvancedProcess() {
  const { state, dispatch } = useSlicer();
  const setup = state.setup!;
  const groups = GROUPS.filter((g) => (g !== "multiColor" || setup.machine.multiMaterial) && setup.settings.some((s) => s.group === g));
  const [tab, setTab] = useState<SettingGroup>(groups[0] ?? "quality");
  const values = effectiveValues(state);
  const preset = setup.processes.find((p) => p.name === state.process);
  const processes = [...setup.processes].sort((a, b) => b.layerHeight - a.layerHeight);
  const changed = Object.keys(state.overrides).filter((id) => preset?.values[id] !== state.overrides[id]).length;

  return (
    <div className="flex flex-col gap-3 pt-1">
      <div className="flex flex-col gap-1.5">
        <span id="preset-label" className="text-xs text-muted-foreground">
          {t.sidebar.preset}
        </span>
        <Select value={state.process} onValueChange={(process) => dispatch({ type: "setProcess", process })}>
          <SelectTrigger aria-labelledby="preset-label">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {processes.map((p) => (
              <SelectItem key={p.name} value={p.name}>
                {formatNumber(p.layerHeight, 2)} mm · {isHighQuality(p) ? "Alta qualidade" : "Padrão"}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        {changed > 0 && (
          <span className="text-xs text-primary">
            {changed} {changed === 1 ? "ajuste alterado" : "ajustes alterados"}
          </span>
        )}
      </div>

      <Tabs value={tab} onValueChange={(v) => setTab(v as SettingGroup)}>
        <TabsList variant="line" aria-label={t.sidebar.process} className="flex w-full justify-start gap-3 overflow-x-auto [scrollbar-width:none]">
          {groups.map((g) => (
            <TabsTrigger key={g} value={g} className="shrink-0 text-xs">
              {groupLabels[g]}
            </TabsTrigger>
          ))}
        </TabsList>
        {groups.map((g) => (
          <TabsContent key={g} value={g} className="flex flex-col divide-y divide-border outline-none">
            {setup.settings
              .filter((s) => s.group === g)
              .map((def) => (
                <SettingRow
                  key={def.id}
                  def={def}
                  value={values[def.id]}
                  modified={def.id in state.overrides && preset?.values[def.id] !== state.overrides[def.id]}
                  onChange={(value) => dispatch({ type: "setOverride", id: def.id, value })}
                  onReset={() => dispatch({ type: "clearOverride", id: def.id })}
                />
              ))}
          </TabsContent>
        ))}
      </Tabs>
    </div>
  );
}
