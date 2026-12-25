import { save } from "@tauri-apps/plugin-dialog";
import { EyeOff, Eye } from "@/components/icons";
import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { confirm } from "@/components/ui/confirm";
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { inputClass } from "@/components/ui/input";
import { t } from "@/i18n";
import { cn } from "@/lib/utils";
import { asAppError } from "../slicer/api";
import { errorMessage } from "../slicer/errors";
import type { SettingDef } from "../slicer/types";
import { communityApi, type SharedItem, type SharedView } from "./api";
import { labelOf, printerName, shortName, valueOf } from "./format";
import { exampleWords } from "./exampleWords";
import { LikeButton, Summary, Uses } from "./SetupCard";
import { useApplySetup } from "./useApplySetup";

interface Props {
  /** From the gallery, or only the view when it came from a file. */
  item: SharedItem | null;
  view: SharedView;
  /** Which of our examples it is. */
  example?: string;
  defs: readonly SettingDef[];
  staff: boolean;
  onLike: () => void;
  onAuthor: (name: string) => void;
  /** Runs a step that needs an account, after signing in when needed. */
  withAccount: (run: () => Promise<void>) => Promise<void>;
  /** Something about it changed on the server or here. */
  onChanged: () => void;
  onClose: () => void;
}

export function SetupDetail({ item, view, example, defs, staff, onLike, onAuthor, withAccount, onChanged, onClose }: Props) {
  const { setup } = view;
  const lesson = example === undefined ? undefined : exampleWords(example);
  const apply = useApplySetup();
  const [busy, setBusy] = useState(false);
  const [reporting, setReporting] = useState(false);
  const [reason, setReason] = useState("");

  const run = async (step: () => Promise<void>, close = false) => {
    setBusy(true);
    try {
      await step();
      if (close) onClose();
    } catch (e) {
      toast.error(errorMessage(asAppError(e)));
    } finally {
      setBusy(false);
    }
  };

  const install = (use: boolean) =>
    run(async () => {
      await apply(item?.id ?? null, setup, use);
      onChanged();
    }, true);

  const saveFile = () =>
    run(async () => {
      const path = await save({ defaultPath: `${setup.name}.json`, filters: [{ name: t.community.fileType, extensions: ["json"] }] });
      if (!path) return;
      await communityApi.saveFile(path, setup);
      toast.success(t.community.fileSaved);
    });

  const unpublish = async (id: string) => {
    const choice = await confirm({
      tone: "danger",
      title: t.community.removeTitle(setup.name),
      description: t.community.removeText,
      choices: [
        { id: "cancel", label: t.community.cancel, variant: "ghost" },
        { id: "remove", label: t.community.remove, variant: "destructive" },
      ],
    });
    if (choice !== "remove") return;
    await run(async () => {
      await communityApi.unpublish(id);
      toast.success(t.community.removed);
      onChanged();
    }, true);
  };

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-2xl" closeLabel={t.community.close}>
        <DialogHeader>
          <DialogTitle className="break-words">{setup.name}</DialogTitle>
          <DialogDescription>
            {item ? (
              <button type="button" onClick={() => onAuthor(item.author)} className="rounded underline underline-offset-2 outline-none hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring">
                {t.community.by(item.author)}
              </button>
            ) : (
              t.community.by(example === undefined ? setup.author : "Brixell")
            )}{" "}
            · {printerName(setup.printer)}
          </DialogDescription>
        </DialogHeader>
        <DialogBody className="flex flex-col gap-5">
          <p className="selectable text-sm break-words whitespace-pre-line">{setup.description}</p>
          {lesson && <p className="rounded-2xl bg-foreground/[0.045] p-3 text-sm text-pretty text-muted-foreground">{t.community.examples.notPrinted}</p>}
          <Summary view={view} defs={defs} className="rounded-2xl bg-foreground/[0.04] p-4 sm:grid-cols-6" />
          <ChangeTable title={t.community.printChanges} hint={t.community.startsFrom(shortName(setup.process.base))} values={setup.process.values} was={view.was} defs={defs} why={lesson?.why} />
          {setup.filament &&
            (Object.keys(setup.filament.values).length > 0 ? (
              <ChangeTable
                title={t.community.filamentChanges(view.material ?? "")}
                hint={t.community.startsFrom(shortName(setup.filament.base))}
                values={setup.filament.values}
                was={view.filamentWas}
                defs={defs}
              />
            ) : (
              <p className="text-sm text-muted-foreground">
                {t.community.filamentChanges(shortName(setup.filament.base))}. {t.community.filamentSame}
              </p>
            ))}
          {lesson && (
            <section className="border-t border-border pt-4">
              <h3 className="text-sm font-medium">{t.community.examples.how}</h3>
              <ol className="mt-2 flex list-decimal flex-col gap-1.5 pl-5 text-sm text-pretty text-muted-foreground">
                {t.community.examples.steps.map((s) => (
                  <li key={s}>{s}</li>
                ))}
              </ol>
              <Button size="sm" variant="ghost" disabled={busy} className="mt-2 -ml-3" onClick={() => void saveFile()}>
                {t.community.saveFile}
              </Button>
            </section>
          )}
          {item && (
            <div className="flex flex-wrap items-center gap-1 border-t border-border pt-3">
              <LikeButton item={item} onLike={onLike} />
              <span className="mr-2 text-xs text-muted-foreground">
                <Uses item={item} />
              </span>
              <Button size="sm" variant="ghost" disabled={busy} onClick={() => void saveFile()}>
                {t.community.saveFile}
              </Button>
              {item.mine ? (
                <Button size="sm" variant="ghost" disabled={busy} className="text-destructive" onClick={() => void unpublish(item.id)}>
                  {t.community.remove}
                </Button>
              ) : (
                <Button size="sm" variant="ghost" aria-expanded={reporting} onClick={() => setReporting((r) => !r)}>
                  {t.community.report}
                </Button>
              )}
              {staff && (
                <Button
                  size="sm"
                  variant="ghost"
                  disabled={busy}
                  onClick={() =>
                    void run(async () => {
                      await communityApi.moderate(item.id, !item.hidden);
                      onChanged();
                    }, true)
                  }
                >
                  {item.hidden ? <Eye /> : <EyeOff />}
                  {item.hidden ? t.community.show : t.community.hide}
                </Button>
              )}
            </div>
          )}
          {item && reporting && (
            <form
              aria-label={t.community.reportTitle}
              className="flex flex-col gap-2"
              onSubmit={(e) => {
                e.preventDefault();
                void run(() =>
                  withAccount(async () => {
                    await communityApi.report(item.id, reason);
                    toast.success(t.community.reported_);
                    setReporting(false);
                    setReason("");
                  }),
                );
              }}
            >
              <label htmlFor="report-reason" className="text-sm text-muted-foreground">
                {t.community.reportText}
              </label>
              <textarea
                id="report-reason"
                value={reason}
                maxLength={300}
                rows={3}
                onChange={(e) => setReason(e.target.value)}
                className={cn(inputClass, "h-auto resize-none py-2")}
              />
              <Button type="submit" size="sm" variant="outline" className="self-end" disabled={busy || reason.trim().length < 3}>
                {t.community.reportSend}
              </Button>
            </form>
          )}
        </DialogBody>
        <DialogFooter>
          <p className="mr-auto max-w-[34ch] text-xs text-muted-foreground">{t.community.useHint}</p>
          <Button variant="outline" disabled={busy} onClick={() => void install(false)}>
            {t.community.install}
          </Button>
          <Button disabled={busy} onClick={() => void install(true)}>
            {t.community.use}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function ChangeTable({
  title,
  hint,
  values,
  was,
  defs,
  why,
}: {
  title: string;
  hint: string;
  values: Record<string, unknown>;
  was: Record<string, unknown>;
  defs: readonly SettingDef[];
  /** Why each one has its value. */
  why?: Record<string, string | undefined>;
}) {
  const ids = Object.keys(values);
  if (ids.length === 0) return null;
  return (
    <section>
      <h3 className="text-sm font-medium">{title}</h3>
      <p className="text-xs text-muted-foreground">{hint}</p>
      <table className="mt-2 w-full table-fixed text-xs">
        <thead className="text-left text-muted-foreground">
          <tr>
            <th scope="col" className="w-1/2 py-1.5 font-normal">
              {t.community.setting}
            </th>
            <th scope="col" className="py-1.5 font-normal">
              {t.community.original}
            </th>
            <th scope="col" className="py-1.5 font-normal">
              {t.community.here}
            </th>
          </tr>
        </thead>
        <tbody>
          {ids.map((id) => (
            <tr key={id} className="border-t border-border/60 align-top">
              <th scope="row" className="py-2 pr-3 text-left font-normal">
                {labelOf(id)}
                {why?.[id] && <span className="mt-0.5 block text-pretty text-muted-foreground">{why[id]}</span>}
              </th>
              <td className="py-2 pr-2 break-words text-muted-foreground tabular-nums">{valueOf(id, was[id], defs)}</td>
              <td className="py-2 font-medium break-words tabular-nums">{valueOf(id, values[id], defs)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}
