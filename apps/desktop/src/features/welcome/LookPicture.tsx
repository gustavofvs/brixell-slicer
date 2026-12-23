import type { CSSProperties, ReactNode } from "react";
import boatDark from "@/assets/banners/home-dark.webp";
import boatLight from "@/assets/banners/home-light.webp";
import type { ResolvedTheme } from "@/lib/theme";
import { cn } from "@/lib/utils";

/** How a picture of the app is dressed, whatever the app itself wears at the moment. */
export interface Look {
  theme: ResolvedTheme;
  glass: boolean;
  edges: boolean;
}

/** Where the picture looks at the banner: the whole boat, or its hull up close. */
const VIEW = {
  whole: { backgroundSize: "250% auto", backgroundPosition: "66.7% 50%" },
  close: { backgroundSize: "375% auto", backgroundPosition: "66% 88%" },
} as const;

/** A piece of the app over a printed boat, so what is glass has something behind it. */
export function LookPicture({ look, view, className, children }: { look: Look; view: keyof typeof VIEW; className?: string; children?: ReactNode }) {
  return (
    <span
      aria-hidden="true"
      className={cn("relative block overflow-hidden bg-background bg-no-repeat text-foreground", look.theme, !look.edges && "plain-edges", className)}
      style={{ ...VIEW[view], backgroundImage: `url(${look.theme === "dark" ? boatDark : boatLight})` }}
    >
      {children}
    </span>
  );
}

/** A panel as the app draws it. The backdrop is set here because the app's own effects setting must not reach the picture. */
export function LookPanel({ look, blur = 9, className, children }: { look: Look; blur?: number; className?: string; children?: ReactNode }) {
  const filter = look.glass ? `blur(${blur}px) saturate(170%)` : "none";
  const style: CSSProperties = { backgroundColor: look.glass ? "var(--glass-bg)" : "var(--popover)", backdropFilter: filter, WebkitBackdropFilter: filter };
  return (
    <span className={cn("glass absolute flex flex-col", className)} style={style}>
      {children}
    </span>
  );
}

/** A line of text too small to read. */
export function Line({ className }: { className?: string }) {
  return <span className={cn("block h-1.5 shrink-0 rounded-full bg-foreground/45", className)} />;
}
