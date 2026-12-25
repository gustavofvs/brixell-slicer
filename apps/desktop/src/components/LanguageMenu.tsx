import { Check, Globe, Monitor } from "@/components/icons";
import { useState, type ReactNode } from "react";
import { toast } from "sonner";
import { FlagIcon } from "@/components/FlagIcon";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Hint } from "@/components/ui/tooltip";
import { t } from "@/i18n";
import { useLocale } from "@/i18n/language";
import { LOCALES, type LocaleId } from "@/lib/locale";
import { cn } from "@/lib/utils";

/** Circular globe that changes the language of the app, in the top bar and at the start of the lesson. */
export function LanguageMenu() {
  const { choice, setLocale } = useLocale();
  const [open, setOpen] = useState(false);
  const pick = (id: LocaleId | null) => {
    setOpen(false);
    setLocale(id).catch(() => toast.error(t.language.failed));
  };

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <Hint label={t.language.title}>
        <PopoverTrigger asChild>
          <button
            type="button"
            aria-label={t.language.title}
            className="inline-flex size-8.5 shrink-0 items-center justify-center rounded-xl bg-transparent text-muted-foreground transition-colors outline-none hover:bg-accent/70 hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring data-[state=open]:bg-accent/75 data-[state=open]:text-foreground"
          >
            <Globe className="size-4" />
          </button>
        </PopoverTrigger>
      </Hint>

      <PopoverContent align="end" sideOffset={8} className="w-64 overflow-hidden rounded-2xl p-1.5">
        <div className="flex flex-col gap-0.5" role="group" aria-label={t.language.title}>
          <Choice active={choice === null} onPick={() => pick(null)} icon={<Monitor className="size-4 w-[18px] shrink-0 text-muted-foreground" />}>
            {t.language.system}
          </Choice>
          {LOCALES.map(({ id, label }) => (
            <Choice key={id} lang={id} active={choice === id} onPick={() => pick(id)} icon={<FlagIcon id={id} />}>
              {label}
            </Choice>
          ))}
        </div>
      </PopoverContent>
    </Popover>
  );
}

function Choice({ active, onPick, icon, lang, children }: { active: boolean; onPick: () => void; icon: ReactNode; lang?: LocaleId; children: ReactNode }) {
  return (
    <button
      type="button"
      lang={lang}
      aria-pressed={active}
      onClick={onPick}
      className={cn(
        "flex h-9 w-full items-center gap-2.5 rounded-xl px-2.5 text-sm text-foreground transition-colors outline-none focus-visible:outline-2 focus-visible:outline-ring",
        active ? "bg-accent/70 font-medium" : "hover:bg-accent/55",
      )}
    >
      {icon}
      <span className="flex-1 truncate text-left">{children}</span>
      {active && <Check className="size-4 shrink-0 text-primary" />}
    </button>
  );
}
