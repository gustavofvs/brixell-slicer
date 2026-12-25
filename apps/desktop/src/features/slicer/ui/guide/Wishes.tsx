import { Droplets, Dumbbell, Feather, Hand, Puzzle, Sun, VolumeX } from "lucide-react";
import { useId } from "react";
import { t } from "@/i18n";
import { cn } from "@/lib/utils";
import { toggleWish, type Wish } from "../../guide/wishes";

const ICONS = { strong: Dumbbell, light: Feather, fits: Puzzle, heat: Sun, water: Droplets, release: Hand, quiet: VolumeX } as const;

/** What else matters, as things to tap. None is needed, and none names a setting. */
export function Wishes({ offered, chosen, onChange, className }: { offered: readonly Wish[]; chosen: readonly Wish[]; onChange: (wishes: Wish[]) => void; className?: string }) {
  const title = useId();
  return (
    <section aria-labelledby={title} className={className}>
      <div className="flex flex-wrap items-baseline gap-x-2">
        <h3 id={title} className="text-sm font-semibold">
          {t.guide.wishes.title}
        </h3>
        <p className="text-xs text-muted-foreground">{t.guide.wishes.hint}</p>
      </div>
      <div role="group" aria-labelledby={title} className="mt-2 flex flex-wrap gap-2">
        {offered.map((wish) => {
          const Icon = ICONS[wish];
          const on = chosen.includes(wish);
          return (
            <button
              key={wish}
              type="button"
              aria-pressed={on}
              onClick={() => onChange(toggleWish(chosen, wish))}
              className={cn(
                "flex min-h-8 items-center gap-1.5 rounded-full px-3 text-sm outline-none transition-[background-color,color,transform] duration-150 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring active:scale-[0.98]",
                on ? "bg-primary text-primary-foreground" : "bg-foreground/[0.05] hover:bg-foreground/[0.1]",
              )}
            >
              <Icon aria-hidden="true" className="size-4" strokeWidth={1.75} />
              {t.guide.wishes[wish]}
            </button>
          );
        })}
      </div>
    </section>
  );
}
