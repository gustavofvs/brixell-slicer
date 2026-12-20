import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

/** Sweeping white shimmer over muted text, respecting prefers-reduced-motion. */
export function ShimmerText({ children, className }: { children: ReactNode; className?: string }) {
  return <span className={cn("text-shimmer font-medium", className)}>{children}</span>;
}

const SPINNER_SIZES = {
  sm: "size-4",
  md: "size-5",
  lg: "size-8",
} as const;

/** Minimalist orbital ring spinner with a soft track and rounded glowing arc. */
export function FluidSpinner({ size = "md", className }: { size?: keyof typeof SPINNER_SIZES; className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      aria-hidden="true"
      className={cn(SPINNER_SIZES[size], "shrink-0 animate-spin text-primary", className)}
    >
      <circle cx="12" cy="12" r="9.5" stroke="currentColor" strokeWidth="2.2" opacity="0.18" />
      <path d="M12 2.5a9.5 9.5 0 0 1 9.5 9.5" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" />
    </svg>
  );
}

/** Tasteful non-tab loading indicator combining the orbital spinner and ShimmerText. */
export function InlineLoader({
  label,
  size = "md",
  vertical = false,
  className,
}: {
  label: string;
  size?: keyof typeof SPINNER_SIZES;
  vertical?: boolean;
  className?: string;
}) {
  return (
    <span
      role="status"
      aria-live="polite"
      className={cn(
        "inline-flex items-center justify-center",
        vertical ? "flex-col gap-3 text-center" : "gap-2",
        className,
      )}
    >
      <FluidSpinner size={size} />
      <ShimmerText className={vertical ? "text-sm tracking-tight" : "text-sm"}>{label}</ShimmerText>
    </span>
  );
}
