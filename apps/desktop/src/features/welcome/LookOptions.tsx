import type { ReactNode } from "react";
import { RadioCard, RadioGroup } from "@/components/ui/radio-group";
import { Switch } from "@/components/ui/switch";
import { t } from "@/i18n/pt-BR";
import { useCelebrationPrefs } from "@/lib/celebrationPrefs";
import { useEffects } from "@/lib/effects";
import { useTheme, type ThemePreference } from "@/lib/theme";
import { ThemePreview } from "../slicer/ui/AppSettingsDialog";

const THEMES: ThemePreference[] = ["system", "light", "dark"];

/** The looks a person has an opinion about on day one; each change shows on the opening itself. */
export function LookOptions() {
  const theme = useTheme();
  const effects = useEffects();
  const brix = useCelebrationPrefs();
  return (
    <div className="-mx-1 mt-5 flex min-h-0 max-w-lg flex-col gap-3 overflow-y-auto p-1">
      <RadioGroup aria-label={t.theme.title} value={theme.preference} onValueChange={(v) => theme.setPreference(v as ThemePreference)} className="grid-cols-3 gap-3">
        {THEMES.map((id) => (
          <RadioCard key={id} value={id} className="gap-2 rounded-2xl p-2">
            <ThemePreview kind={id} />
            <span className="px-1 pb-0.5 text-sm font-medium">{t.theme[id]}</span>
          </RadioCard>
        ))}
      </RadioGroup>
      <div className="divide-y divide-border rounded-2xl bg-foreground/[0.04]">
        <Option label={t.effects.edges} hint={t.effects.edgesHint}>
          <Switch aria-label={t.effects.edges} checked={effects.glassEdges} onCheckedChange={effects.setGlassEdges} />
        </Option>
        <Option label={t.lesson.look.calm} hint={t.lesson.look.calmHint}>
          <Switch aria-label={t.lesson.look.calm} checked={effects.level === "light"} onCheckedChange={(on) => effects.setPreference(on ? "light" : "full")} />
        </Option>
        <Option label={t.brixMotion.celebration} hint={t.brixMotion.celebrationHint}>
          <Switch aria-label={t.brixMotion.celebration} checked={brix.celebrationEnabled} onCheckedChange={brix.setCelebrationEnabled} />
        </Option>
      </div>
    </div>
  );
}

function Option({ label, hint, children }: { label: string; hint: string; children: ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-4 px-4 py-3">
      <div className="min-w-0">
        <p className="text-sm font-medium">{label}</p>
        <p className="text-xs text-pretty text-muted-foreground">{hint}</p>
      </div>
      {children}
    </div>
  );
}
