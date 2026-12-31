import brixMascot from "@/assets/brand/brix-mascot.webp";
import { ArrowRight } from "@/components/icons";
import { t } from "@/i18n";
import { useHelp } from "@/lib/helpPrefs";
import { cn } from "@/lib/utils";

/** Hands the settings over to Brix: the one shortcut of the print section, so it looks like nothing else there. */
export function AskBrix({ disabled, onClick }: { disabled: boolean; onClick: () => void }) {
  const mascot = useHelp("mascot");
  return (
    <button
      type="button"
      disabled={disabled}
      onClick={onClick}
      className={cn(
        "ask-brix group relative flex w-full items-center gap-2.5 rounded-[22px] py-3.5 pr-3 text-left text-white outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring",
        mascot ? "mt-3 pl-2" : "pl-4",
      )}
    >
      {mascot && (
        <span className="relative -my-3.5 w-[4.5rem] shrink-0 self-stretch" aria-hidden="true">
          <img src={brixMascot} alt="" draggable={false} className="ask-brix-figure absolute bottom-0.5 left-0 size-[4.75rem] max-w-none object-contain" />
        </span>
      )}
      <span className="relative min-w-0 flex-1">
        <span className="block text-base leading-tight font-semibold text-balance">{t.guide.open}</span>
        <span className="mt-0.5 block text-xs leading-snug text-pretty text-white/80">{t.guide.openHint}</span>
      </span>
      <span className="ask-brix-go relative flex size-8 shrink-0 items-center justify-center rounded-full bg-white text-[#0b1740]" aria-hidden="true">
        <ArrowRight className="size-4" />
      </span>
    </button>
  );
}
