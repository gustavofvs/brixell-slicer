import { Box, Layers2, Play } from "lucide-react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { useEffect, useRef, useState } from "react";
import { t } from "@/i18n/pt-BR";
import { useCelebrationPrefs } from "@/lib/celebrationPrefs";
import { useEffects } from "@/lib/effects";
import { BRIXELL_EASE } from "@/lib/motion";
import { useTheme } from "@/lib/theme";
import { BrixFace } from "../slicer/ui/Brix";
import { Line, LookPanel, LookPicture, type Look } from "./LookPicture";

const PARTY_MS = 2200;
const COLORS = ["#f4f4f5", "#ea580c", "#2563eb", "#16a34a"];

/** The app in small, wearing what the person picked: each choice shows here at once. */
export function LookPreview() {
  const { resolved } = useTheme();
  const { level, glassEdges } = useEffects();
  const { celebrationEnabled } = useCelebrationPrefs();
  const reduced = Boolean(useReducedMotion());
  const [party, setParty] = useState(false);
  const was = useRef(celebrationEnabled);
  const look: Look = { theme: resolved, glass: level === "full", edges: glassEdges };

  // Turning Brix on plays what he does; turning him off takes him away.
  useEffect(() => {
    if (was.current === celebrationEnabled) return;
    was.current = celebrationEnabled;
    setParty(celebrationEnabled);
    if (!celebrationEnabled) return;
    const timer = window.setTimeout(() => setParty(false), PARTY_MS);
    return () => window.clearTimeout(timer);
  }, [celebrationEnabled]);

  return (
    <figure className="flex w-full max-w-[32rem] flex-col items-center gap-4 pr-4">
      <LookPicture look={look} view="whole" className="aspect-[1.07] w-full rounded-3xl shadow-[0_30px_70px_-24px_rgb(0_0_0/0.55)] ring-1 ring-foreground/10">
        <LookPanel look={look} className="inset-x-[4%] top-[4%] h-[10%] flex-row items-center gap-3 rounded-full px-4">
          <Line className="w-10" />
          <Line className="w-10 bg-foreground/25" />
          <Line className="w-10 bg-foreground/25" />
          <span className="ml-auto flex h-[62%] items-center gap-1.5 rounded-full bg-foreground px-3 text-background">
            <Layers2 className="size-3" />
            <Line className="w-7 bg-background/80" />
          </span>
        </LookPanel>
        <LookPanel look={look} className="top-[18%] bottom-[4%] left-[4%] w-[37%] gap-3 rounded-[20px] p-4">
          <span className="flex items-center gap-2">
            <Box className="size-4 text-foreground/70" />
            <Line className="h-2 w-16 bg-foreground/70" />
          </span>
          {COLORS.map((color) => (
            <span key={color} className="flex items-center gap-2">
              <span className="size-5 shrink-0 rounded-md ring-1 ring-black/10" style={{ background: color }} />
              <span className="flex h-5 flex-1 items-center rounded-full bg-foreground/[0.08] px-2.5">
                <Line className="w-3/5" />
              </span>
            </span>
          ))}
          <span className="mt-auto flex flex-col gap-2">
            <Line className="w-4/5" />
            <Line className="w-3/5 bg-foreground/25" />
          </span>
        </LookPanel>
        <LookPanel look={look} className="right-[4%] bottom-[4%] h-[11%] w-[48%] flex-row items-center gap-3 rounded-full px-3">
          <span className="flex size-6 shrink-0 items-center justify-center rounded-full bg-primary text-white">
            <Play className="size-3 translate-x-px" />
          </span>
          <span className="h-1.5 flex-1 rounded-full bg-foreground/15">
            <span className="block h-full w-2/3 rounded-full bg-primary" />
          </span>
        </LookPanel>
        <AnimatePresence>
          {party && (
            <motion.span
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0, transition: { duration: 0.24, ease: BRIXELL_EASE } }}
              transition={{ duration: 0.16, ease: BRIXELL_EASE }}
              className="absolute inset-0 flex items-center justify-center bg-background/35 backdrop-blur-sm"
            >
              <motion.span
                className="block"
                initial={reduced ? { opacity: 0 } : { y: 80, scale: 0.55 }}
                animate={reduced ? { opacity: 1 } : { y: 0, scale: 1 }}
                transition={reduced ? { duration: 0.2 } : { type: "spring", stiffness: 420, damping: 22 }}
              >
                <BrixFace size={190} live gesture="cheer" />
              </motion.span>
            </motion.span>
          )}
        </AnimatePresence>
      </LookPicture>
      <figcaption className="text-sm font-medium text-muted-foreground">{t.lesson.look.preview}</figcaption>
    </figure>
  );
}
