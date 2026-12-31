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
      title={t.guide.openHint}
      className={cn(
        "ask-brix group relative flex w-full items-center gap-2 rounded-[18px] py-2.5 pr-2.5 text-left text-white outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring",
        mascot ? "mt-1.5 pl-1.5" : "pl-4",
      )}
    >
      {mascot && (
        <span className="relative -my-2.5 w-14 shrink-0 self-stretch" aria-hidden="true">
          <img src={brixMascot} alt="" draggable={false} className="ask-brix-figure absolute bottom-0.5 left-0 size-[3.75rem] max-w-none object-contain" />
        </span>
      )}
      <span className="relative min-w-0 flex-1">
        <span className="block text-[15px] leading-tight font-semibold text-balance">{t.guide.open}</span>
        <span className="sr-only">{t.guide.openHint}</span>
      </span>
      <span className="ask-brix-go relative flex size-8 shrink-0 items-center justify-center rounded-full bg-white text-[#0b1740]" aria-hidden="true">
        <ArrowRight className="size-4" />
      </span>
    </button>
  );
}
