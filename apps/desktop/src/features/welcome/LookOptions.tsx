import { Check } from "@/components/icons";
import type { ReactNode } from "react";
import brixMascot from "@/assets/brand/brix-mascot.webp";
import { RadioCard, RadioGroup } from "@/components/ui/radio-group";
import { t } from "@/i18n";
import { useCelebrationPrefs } from "@/lib/celebrationPrefs";
import { useEffects } from "@/lib/effects";
import { useTheme, type ThemePreference } from "@/lib/theme";
import { ThemePreview } from "../slicer/ui/AppSettingsDialog";
import { Line, LookPanel, LookPicture, type Look } from "./LookPicture";

const L = () => t.lesson.look;

/** The looks a person has an opinion about on day one, picked by picture: nobody has to know what a word means. */
export function LookOptions() {
  const theme = useTheme();
  const effects = useEffects();
  const brix = useCelebrationPrefs();
  const look: Look = { theme: theme.resolved, glass: effects.level === "full", edges: effects.glassEdges };
  return (
    <div className="scroll-fade -mx-1 mt-4 flex min-h-0 max-w-2xl flex-col gap-1.5 overflow-y-auto px-1 py-2">
      <Question
        copy={L().theme}
        value={theme.preference}
        onChange={(v) => theme.setPreference(v as ThemePreference)}
        options={(["light", "dark", "system"] as const).map((id) => ({ id, label: L().theme[id], picture: <ThemePreview kind={id} /> }))}
      />
      <Question
        copy={L().glass}
        value={look.glass ? "on" : "off"}
        onChange={(v) => effects.setPreference(v === "on" ? "full" : "light")}
        options={(["on", "off"] as const).map((id) => ({ id, label: L().glass[id], picture: <Peek look={{ ...look, glass: id === "on" }} /> }))}
      />
      <Question
        copy={L().edges}
        value={look.edges ? "on" : "off"}
        onChange={(v) => effects.setGlassEdges(v === "on")}
        options={(["off", "on"] as const).map((id) => ({ id, label: L().edges[id], picture: <Peek look={{ ...look, edges: id === "on" }} close /> }))}
      />
      <Question
        copy={L().party}
        value={brix.celebrationEnabled ? "on" : "off"}
        onChange={(v) => brix.setCelebrationEnabled(v === "on")}
        options={(["on", "off"] as const).map((id) => ({
          id,
          label: L().party[id],
          picture: (
            <LookPicture look={look} view="close" className="size-full">
              {id === "on" && (
                <span className="absolute inset-0 flex items-center justify-center bg-background/35 backdrop-blur-[2px]">
                  <img src={brixMascot} alt="" draggable={false} className="h-[86%] object-contain" />
                </span>
              )}
            </LookPicture>
          ),
        }))}
      />
    </div>
  );
}

/** A panel over the boat; `close` magnifies its corner, where the rim shows. */
function Peek({ look, close = false }: { look: Look; close?: boolean }) {
  return (
    <LookPicture look={look} view="close" className="size-full">
      <LookPanel look={look} blur={5} className={close ? "top-[22%] left-[14%] h-[70%] w-[70%] origin-top-left scale-[2.2] gap-1 rounded-lg p-2" : "inset-y-[16%] left-[10%] w-[58%] justify-center gap-1.5 rounded-xl px-2.5"}>
        <Line className="w-4/5 bg-foreground/70" />
        <Line className="w-1/2" />
      </LookPanel>
    </LookPicture>
  );
}

interface QuestionProps {
  copy: { title: string; hint: string };
  value: string;
  onChange: (id: string) => void;
  options: { id: string; label: string; picture: ReactNode }[];
}

function Question({ copy, value, onChange, options }: QuestionProps) {
  return (
    <div className="flex items-center gap-4">
      <div className="min-w-0 flex-1">
        <p className="text-base font-semibold tracking-[-0.01em]">{copy.title}</p>
        <p className="mt-0.5 text-sm leading-snug text-pretty text-muted-foreground">{copy.hint}</p>
      </div>
      <RadioGroup aria-label={copy.title} value={value} onValueChange={onChange} className="flex shrink-0 gap-2">
        {options.map((o) => (
          <RadioCard key={o.id} value={o.id} className="w-[6.25rem] items-center gap-0.5 rounded-2xl p-1.5">
            <span className="flex aspect-[16/10] w-full overflow-hidden rounded-[10px]">{o.picture}</span>
            <span className="text-xs font-medium">{o.label}</span>
            <span
              aria-hidden="true"
              className="absolute -top-1 -right-1 flex size-5 scale-90 items-center justify-center rounded-full bg-primary text-white opacity-0 transition-[opacity,transform] duration-150 group-data-[state=checked]/radio:scale-100 group-data-[state=checked]/radio:opacity-100"
            >
              <Check className="size-3" strokeWidth={3} />
            </span>
          </RadioCard>
        ))}
      </RadioGroup>
    </div>
  );
}
