import { motion } from "motion/react";
import { t } from "../../../i18n/pt-BR";
import { formatNumber } from "../../../lib/format";
import { inDesktopApp } from "../../../lib/tauri";
import { useSlicer } from "../SlicerContext";
import { ChevronIcon, CloseIcon, CubeIcon, FolderIcon, PlusIcon, ShapesIcon } from "./icons";
import { PrinterArt } from "./PrinterArt";
import { ShapeMenu } from "./ShapeMenu";

const rise = {
  hidden: { opacity: 0, y: 14 },
  show: (i: number) => ({ opacity: 1, y: 0, transition: { delay: 0.04 * i, duration: 0.35, ease: [0.2, 0.8, 0.2, 1] as const } }),
};

export function HomeScreen() {
  const { state, dispatch, actions, recent, printers } = useSlicer();
  const ready = state.setup !== null;
  const machine = state.setup?.machine;
  const hour = new Date().getHours();

  const newProject = () => {
    actions.clearPlate();
    dispatch({ type: "setView", view: "prepare" });
  };

  return (
    <div className="stage h-full overflow-auto">
      <div className="mx-auto grid min-h-full max-w-6xl grid-cols-[minmax(0,1fr)_340px] gap-8 px-10 py-10">
        <div className="flex min-w-0 flex-col gap-8">
          <motion.header variants={rise} initial="hidden" animate="show" custom={0}>
            <p className="text-sm font-medium text-accent">{t.home.greeting(hour)}</p>
            <h1 className="mt-1 text-3xl font-semibold tracking-tight text-balance">{t.home.question}</h1>
            {!inDesktopApp() && <p className="mt-2 text-sm text-warn">{t.plate.desktopOnly}</p>}
          </motion.header>

          <div className="grid grid-cols-3 gap-3">
            {state.objects.length > 0 && (
              <ActionCard
                i={1}
                icon={<CubeIcon size={22} />}
                title={t.home.continue}
                hint={t.home.continueHint(state.objects.length)}
                onClick={() => dispatch({ type: "setView", view: "prepare" })}
                primary
              />
            )}
            <ActionCard i={2} icon={<PlusIcon size={22} />} title={t.home.newProject} hint={t.home.newProjectHint} onClick={newProject} disabled={!ready} primary={state.objects.length === 0} />
            <ActionCard i={3} icon={<FolderIcon size={22} />} title={t.home.openFile} hint={t.home.openFileHint} onClick={() => void actions.openFiles()} disabled={!ready} />
            <motion.div variants={rise} initial="hidden" animate="show" custom={4}>
              <ShapeMenu
                onPick={(kind) => void actions.addPrimitive(kind)}
                trigger={({ toggle, open }) => (
                  <CardButton icon={<ShapesIcon size={22} />} title={t.home.shapes} hint={t.home.shapesHint} onClick={toggle} disabled={!ready} expanded={open} />
                )}
              />
            </motion.div>
          </div>

          <motion.section variants={rise} initial="hidden" animate="show" custom={5} aria-labelledby="recent-title" className="flex flex-col gap-2">
            <h2 id="recent-title" className="section-title">
              {t.home.recent}
            </h2>
            {recent.length === 0 ? (
              <p className="panel px-4 py-6 text-center text-sm text-muted">{t.home.recentEmpty}</p>
            ) : (
              <ul className="panel divide-y divide-border overflow-hidden">
                {recent.map((r, i) => (
                  <motion.li
                    key={r.path}
                    initial={{ opacity: 0 }}
                    animate={{ opacity: 1, transition: { delay: 0.2 + i * 0.03 } }}
                    className="group flex items-center gap-3 px-3 py-2 hover:bg-white/4"
                  >
                    <span className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-accent/15 text-accent">
                      <CubeIcon size={18} />
                    </span>
                    <button
                      type="button"
                      disabled={!ready}
                      onClick={() => void actions.openFiles([r.path])}
                      className="min-w-0 flex-1 text-left disabled:opacity-50"
                    >
                      <span className="block truncate font-medium">{r.name}</span>
                      <span className="block truncate text-xs text-faint">{r.path}</span>
                    </button>
                    <span className="shrink-0 text-xs text-faint tabular-nums">{t.home.ago(new Date(r.openedAt))}</span>
                    <button
                      type="button"
                      aria-label={`${t.home.forget}: ${r.name}`}
                      title={t.home.forget}
                      onClick={() => actions.forgetRecent(r.path)}
                      className="rounded p-1 text-faint opacity-0 group-hover:opacity-100 hover:text-fg focus-visible:opacity-100"
                    >
                      <CloseIcon size={14} />
                    </button>
                  </motion.li>
                ))}
              </ul>
            )}
          </motion.section>
        </div>

        <motion.aside variants={rise} initial="hidden" animate="show" custom={3} className="flex flex-col gap-4">
          <section aria-labelledby="printer-title" className="panel relative overflow-hidden p-5">
            <div className="pointer-events-none absolute -top-16 -right-16 size-56 rounded-full bg-accent/20 blur-3xl" />
            <h2 id="printer-title" className="section-title">
              {t.home.printer}
            </h2>
            <PrinterArt className="relative mx-auto my-3 w-full max-w-64" />
            {machine ? (
              <>
                <p className="text-base font-semibold">{machine.name}</p>
                <ul className="mt-1 flex flex-col gap-0.5 text-xs text-muted">
                  <li>{t.home.bed(formatNumber(machine.bedSize[0]), formatNumber(machine.bedSize[1]), formatNumber(machine.maxHeight))}</li>
                  <li>{t.home.nozzle(formatNumber(machine.nozzleDiameter, 1))}</li>
                  {machine.multiMaterial && <li>{t.home.ace}</li>}
                </ul>
                <label className="mt-4 flex flex-col gap-1">
                  <span className="section-title">{t.home.changePrinter}</span>
                  <select className="field" value={machine.name} onChange={(e) => void actions.choosePrinter(e.target.value)}>
                    {(printers.length > 0 ? printers : [machine]).map((p) => (
                      <option key={p.name} value={p.name}>
                        {p.name}
                      </option>
                    ))}
                  </select>
                </label>
                <p className="mt-2 text-xs text-faint">{t.home.morePrinters}</p>
              </>
            ) : (
              <p className="text-sm text-muted">{t.plate.loading}</p>
            )}
          </section>
        </motion.aside>
      </div>
    </div>
  );
}

function ActionCard(props: { i: number; icon: React.ReactNode; title: string; hint: string; onClick: () => void; disabled?: boolean; primary?: boolean }) {
  return (
    <motion.div variants={rise} initial="hidden" animate="show" custom={props.i}>
      <CardButton {...props} />
    </motion.div>
  );
}

function CardButton({
  icon,
  title,
  hint,
  onClick,
  disabled,
  primary,
  expanded,
}: {
  icon: React.ReactNode;
  title: string;
  hint: string;
  onClick: () => void;
  disabled?: boolean;
  primary?: boolean;
  expanded?: boolean;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      aria-expanded={expanded}
      className={`group flex h-full w-full flex-col items-start gap-3 rounded-(--radius-panel) border p-4 text-left transition-[transform,border-color,background-color] duration-200 ease-out hover:-translate-y-0.5 active:scale-[0.98] disabled:pointer-events-none disabled:opacity-50 ${
        primary ? "border-accent/50 bg-accent/15 hover:bg-accent/22" : "border-border bg-surface hover:border-faint/60 hover:bg-surface-raised"
      }`}
    >
      <span className={`flex size-10 items-center justify-center rounded-xl ${primary ? "bg-accent text-accent-fg" : "bg-white/6 text-accent"}`}>{icon}</span>
      <span>
        <span className="flex items-center gap-1 font-semibold">
          {title}
          <ChevronIcon size={14} className="text-faint transition-transform group-hover:translate-x-0.5" />
        </span>
        <span className="mt-0.5 block text-xs text-muted">{hint}</span>
      </span>
    </button>
  );
}
