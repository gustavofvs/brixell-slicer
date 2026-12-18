import { AnimatePresence, motion } from "motion/react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { t } from "../../../i18n/pt-BR";
import { PRIMITIVES, type PrimitiveKind } from "../types";

/** Little drawings of each ready-made shape. */
export function ShapeGlyph({ kind, size = 28 }: { kind: PrimitiveKind; size?: number }) {
  const common = { fill: "currentColor", fillOpacity: 0.18, stroke: "currentColor", strokeWidth: 1.6, strokeLinejoin: "round" as const };
  return (
    <svg width={size} height={size} viewBox="0 0 32 32" aria-hidden="true">
      {kind === "cube" && (
        <g {...common}>
          <path d="m16 4 11 6v12l-11 6-11-6V10z" />
          <path d="m5 10 11 6 11-6M16 16v12" fill="none" />
        </g>
      )}
      {kind === "cylinder" && (
        <g {...common}>
          <path d="M6 8v16c0 2.2 4.5 4 10 4s10-1.8 10-4V8" />
          <ellipse cx="16" cy="8" rx="10" ry="4" />
        </g>
      )}
      {kind === "sphere" && (
        <g {...common}>
          <circle cx="16" cy="16" r="11" />
          <ellipse cx="16" cy="16" rx="11" ry="4" fill="none" />
        </g>
      )}
      {kind === "cone" && (
        <g {...common}>
          <path d="M16 4 6 24c0 2.2 4.5 4 10 4s10-1.8 10-4z" />
          <ellipse cx="16" cy="24" rx="10" ry="4" fill="none" />
        </g>
      )}
      {kind === "torus" && (
        <g {...common}>
          <ellipse cx="16" cy="17" rx="12" ry="7" />
          <ellipse cx="16" cy="16" rx="5" ry="2.4" fill="var(--color-surface)" fillOpacity={1} />
        </g>
      )}
    </svg>
  );
}

interface Props {
  trigger: (props: { open: boolean; toggle: () => void }) => ReactNode;
  onPick: (kind: PrimitiveKind) => void;
  align?: "left" | "right";
  extra?: ReactNode;
}

/** Popover with the ready-made shapes. Closes on pick, Escape or click outside. */
export function ShapeMenu({ trigger, onPick, align = "left", extra }: Props) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent | KeyboardEvent) => {
      if (e instanceof KeyboardEvent ? e.key === "Escape" : !root.current?.contains(e.target as Node)) setOpen(false);
    };
    window.addEventListener("mousedown", close);
    window.addEventListener("keydown", close);
    return () => {
      window.removeEventListener("mousedown", close);
      window.removeEventListener("keydown", close);
    };
  }, [open]);

  return (
    <div ref={root} className="relative">
      {trigger({ open, toggle: () => setOpen((o) => !o) })}
      <AnimatePresence>
        {open && (
          <motion.div
            role="menu"
            initial={{ opacity: 0, y: -6, scale: 0.97 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: -4, scale: 0.98 }}
            transition={{ duration: 0.16 }}
            className={`glass absolute top-full z-40 mt-2 w-64 rounded-xl p-2 ${align === "right" ? "right-0" : "left-0"}`}
          >
            {extra && <div className="mb-2 border-b border-white/10 pb-2">{extra}</div>}
            <p className="section-title px-1 pb-1.5">{t.toolbar.addShape}</p>
            <div className="grid grid-cols-5 gap-1">
              {PRIMITIVES.map((kind) => (
                <button
                  key={kind}
                  type="button"
                  role="menuitem"
                  title={t.shapes[kind]}
                  aria-label={t.shapes[kind]}
                  onClick={() => {
                    setOpen(false);
                    onPick(kind);
                  }}
                  className="flex aspect-square items-center justify-center rounded-lg text-accent hover:bg-accent/15 active:scale-95"
                >
                  <ShapeGlyph kind={kind} />
                </button>
              ))}
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
