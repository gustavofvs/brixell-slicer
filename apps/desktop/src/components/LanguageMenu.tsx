import { Check, Globe } from "lucide-react";
import { useState } from "react";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Hint } from "@/components/ui/tooltip";
import { t } from "@/i18n/pt-BR";
import { LOCALES, useLocale, type LocaleId } from "@/lib/locale";
import { cn } from "@/lib/utils";

/** OpenBot-style circular globe language selector in the TopBar. */
export function LanguageMenu() {
  const { locale, setLocale } = useLocale();
  const [open, setOpen] = useState(false);

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <Hint label={t.language.title}>
        <PopoverTrigger asChild>
          <button
            type="button"
            aria-label={t.language.title}
            className="inline-flex size-8 shrink-0 items-center justify-center rounded-full border border-border bg-transparent text-muted-foreground transition-colors outline-none hover:border-border-strong hover:bg-muted/60 hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring data-[state=open]:border-border-strong data-[state=open]:bg-muted/70 data-[state=open]:text-foreground"
          >
            <Globe className="size-4" />
          </button>
        </PopoverTrigger>
      </Hint>

      <PopoverContent align="end" sideOffset={8} className="w-64 overflow-hidden rounded-2xl p-1.5">
        <div className="flex flex-col gap-0.5" role="group" aria-label={t.language.title}>
          {LOCALES.map((opt) => {
            const active = opt.id === locale;
            return (
              <button
                key={opt.id}
                type="button"
                disabled={!opt.available}
                onClick={() => {
                  if (!opt.available) return;
                  setLocale(opt.id);
                  setOpen(false);
                }}
                className={cn(
                  "flex h-9 w-full items-center gap-2.5 rounded-xl px-2.5 text-sm transition-colors outline-none focus-visible:outline-2 focus-visible:outline-ring",
                  active
                    ? "bg-accent/70 font-medium text-foreground"
                    : opt.available
                      ? "text-foreground hover:bg-accent/55"
                      : "cursor-default text-muted-foreground opacity-65",
                )}
              >
                <FlagIcon id={opt.id} />
                <span className="flex-1 truncate text-left">{opt.label}</span>
                {active ? (
                  <Check className="size-4 shrink-0 text-primary" />
                ) : !opt.available ? (
                  <span className="shrink-0 rounded-full border border-border px-2 py-px text-2xs text-muted-foreground">
                    {t.language.soon}
                  </span>
                ) : null}
              </button>
            );
          })}
        </div>
        <p className="mt-1 border-t border-border px-2.5 pt-2 pb-1 text-2xs text-muted-foreground">{t.language.soonHint}</p>
      </PopoverContent>
    </Popover>
  );
}

/** Crisp inline SVG flags (WebView2 on Windows renders flag emojis as plain letters). */
function FlagIcon({ id }: { id: LocaleId }) {
  return (
    <span className="inline-flex h-[13px] w-[18px] shrink-0 overflow-hidden rounded-[3px] ring-1 ring-black/15" aria-hidden="true">
      {id === "pt-BR" && (
        <svg viewBox="0 0 18 13" className="h-full w-full">
          <rect width="18" height="13" fill="#009c3b" />
          <polygon points="9,1.8 16,6.5 9,11.2 2,6.5" fill="#ffdf00" />
          <circle cx="9" cy="6.5" r="2.6" fill="#002776" />
          <path d="M6.6 6.2 Q9 5.3 11.4 6.9" stroke="#ffffff" strokeWidth="0.6" fill="none" />
        </svg>
      )}
      {id === "en-US" && (
        <svg viewBox="0 0 18 13" className="h-full w-full">
          <rect width="18" height="13" fill="#ffffff" />
          <rect y="0" width="18" height="1.86" fill="#b22234" />
          <rect y="3.71" width="18" height="1.86" fill="#b22234" />
          <rect y="7.43" width="18" height="1.86" fill="#b22234" />
          <rect y="11.14" width="18" height="1.86" fill="#b22234" />
          <rect width="8" height="7.43" fill="#3c3b6e" />
        </svg>
      )}
      {id === "es" && (
        <svg viewBox="0 0 18 13" className="h-full w-full">
          <rect width="18" height="13" fill="#c60b1e" />
          <rect y="3.25" width="18" height="6.5" fill="#ffc400" />
        </svg>
      )}
      {id === "de" && (
        <svg viewBox="0 0 18 13" className="h-full w-full">
          <rect width="18" height="4.33" fill="#111111" />
          <rect y="4.33" width="18" height="4.34" fill="#dd0000" />
          <rect y="8.67" width="18" height="4.33" fill="#ffce00" />
        </svg>
      )}
      {id === "fr" && (
        <svg viewBox="0 0 18 13" className="h-full w-full">
          <rect width="6" height="13" fill="#002395" />
          <rect x="6" width="6" height="13" fill="#ffffff" />
          <rect x="12" width="6" height="13" fill="#ed2939" />
        </svg>
      )}
      {id === "it" && (
        <svg viewBox="0 0 18 13" className="h-full w-full">
          <rect width="6" height="13" fill="#009246" />
          <rect x="6" width="6" height="13" fill="#ffffff" />
          <rect x="12" width="6" height="13" fill="#ce2b37" />
        </svg>
      )}
      {id === "ja" && (
        <svg viewBox="0 0 18 13" className="h-full w-full">
          <rect width="18" height="13" fill="#ffffff" />
          <circle cx="9" cy="6.5" r="3.4" fill="#bc002d" />
        </svg>
      )}
      {id === "ko" && (
        <svg viewBox="0 0 18 13" className="h-full w-full">
          <rect width="18" height="13" fill="#ffffff" />
          <circle cx="9" cy="6.5" r="3.1" fill="#cd2e3a" />
          <path d="M5.9 6.5 A3.1 3.1 0 0 0 12.1 6.5 A1.55 1.55 0 0 0 9 6.5 A1.55 1.55 0 0 1 5.9 6.5 Z" fill="#0047a0" />
        </svg>
      )}
      {id === "zh-CN" && (
        <svg viewBox="0 0 18 13" className="h-full w-full">
          <rect width="18" height="13" fill="#de2910" />
          <polygon points="4.2,2.2 4.8,3.9 6.6,3.9 5.1,5 5.7,6.7 4.2,5.6 2.7,6.7 3.3,5 1.8,3.9 3.6,3.9" fill="#ffde00" />
          <circle cx="7.9" cy="2.6" r="0.55" fill="#ffde00" />
          <circle cx="9" cy="4.0" r="0.55" fill="#ffde00" />
          <circle cx="9" cy="5.7" r="0.55" fill="#ffde00" />
          <circle cx="7.9" cy="7.0" r="0.55" fill="#ffde00" />
        </svg>
      )}
    </span>
  );
}
