import { AnimatePresence, motion } from "motion/react";
import { useId, useState, type ReactNode } from "react";
import { ChevronIcon } from "../icons";

interface Props {
  title: string;
  icon: ReactNode;
  /** Shown on the right of the header (a count, a switch…). */
  aside?: ReactNode;
  defaultOpen?: boolean;
  children: ReactNode;
  className?: string;
}

/** A sidebar block that folds away, like Orca's Printer / Filament / Process. */
export function Section({ title, icon, aside, defaultOpen = true, children, className = "" }: Props) {
  const [open, setOpen] = useState(defaultOpen);
  const id = useId();
  return (
    <section className={`panel flex min-h-0 flex-col ${className}`}>
      <div className="flex h-10 shrink-0 items-center gap-2 pr-2 pl-3">
        <button
          type="button"
          aria-expanded={open}
          aria-controls={id}
          onClick={() => setOpen((o) => !o)}
          className="flex min-w-0 flex-1 items-center gap-2 text-left"
        >
          <ChevronIcon
            size={14}
            className={`shrink-0 text-faint transition-transform duration-200 ${open ? "rotate-90" : ""}`}
          />
          <span className="text-accent">{icon}</span>
          <span className="truncate text-[13px] font-semibold">{title}</span>
        </button>
        {aside}
      </div>
      <AnimatePresence initial={false}>
        {open && (
          <motion.div
            id={id}
            initial={{ height: 0, opacity: 0 }}
            animate={{ height: "auto", opacity: 1 }}
            exit={{ height: 0, opacity: 0 }}
            transition={{ duration: 0.22, ease: [0.2, 0.8, 0.2, 1] }}
            className="flex min-h-0 flex-col overflow-hidden"
          >
            <div className="flex min-h-0 flex-col px-3 pb-3">{children}</div>
          </motion.div>
        )}
      </AnimatePresence>
    </section>
  );
}
