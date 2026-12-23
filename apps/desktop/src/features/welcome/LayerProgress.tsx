import { cn } from "@/lib/utils";

/** Outline of the little vase the lesson prints, 0..1 from the bottom up. */
const width = (k: number) => 0.52 + 0.3 * Math.sin(k * Math.PI * 1.25 + 0.35) + 0.16 * k ** 6;

/** How far the lesson is, as a vase that gains one layer per step. */
export function LayerProgress({ done, total, className }: { done: number; total: number; className?: string }) {
  return (
    <span aria-hidden="true" className={cn("flex w-9 shrink-0 flex-col-reverse items-center gap-px", className)}>
      {Array.from({ length: total }, (_, i) => (
        <span
          key={i}
          className={cn("h-[3px] rounded-full transition-colors duration-300", i < done ? "bg-primary" : "bg-foreground/12")}
          style={{ width: `${Math.round(width(total > 1 ? i / (total - 1) : 0) * 100)}%` }}
        />
      ))}
    </span>
  );
}
