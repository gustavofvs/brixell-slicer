import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { t } from "@/i18n";
import { midSentence } from "@/lib/format";
import { getLocale } from "@/lib/locale";
import { useBrixellAccount } from "../accounts/BrixellAccount";
import type { Origin } from "../community/api";
import { countPrint, setCounting } from "../community/counting";
import { printerName } from "../community/format";
import { PublishDialog } from "../community/PublishDialog";
import type { PrintRecord } from "./prints";

export type AfterStep =
  | { kind: "count"; use: Parameters<typeof countPrint>[0]; preset: string }
  | { kind: "publish"; origin: Origin };

/** A name and a text to start from, saying only what this print showed. */
export function draftOf(r: PrintRecord, origin: Origin): { name: string; description: string } {
  const material = r.materials.join(" + ");
  const layer = Number(origin.changes.process.values.layer_height ?? parseFloat(origin.changes.process.base));
  const kind = r.own ? layer > 0 && `${layer.toLocaleString(getLocale(), { minimumFractionDigits: 2 })} mm` : midSentence(t.guide.tastes[r.taste].label);
  const name = [material, kind].filter(Boolean).join(" ");
  return {
    name: name.slice(0, 50),
    description: t.learn.after.draft(printerName(origin.changes.printer), material, Math.max(1, Math.round(r.printSeconds / 60))),
  };
}

/** What may come of an answer: the print counts for who made the settings, or the person shares their own. */
export function AfterAnswer({ step, record, onDone }: { step: AfterStep; record: PrintRecord; onDone: () => void }) {
  const { account, signIn } = useBrixellAccount();
  const [publishing, setPublishing] = useState(false);
  const first = useRef<HTMLButtonElement>(null);
  // The button that had the focus is gone.
  useEffect(() => first.current?.focus(), []);

  const agree = (on: boolean) => {
    setCounting(on);
    if (on && step.kind === "count") {
      countPrint(step.use);
      // It waits here until the sign-in ends, also if that is another day.
      if (account.kind === "signedOut") void signIn();
    }
    onDone();
  };

  const count = step.kind === "count";
  return (
    <div role="status">
      <h2 className="min-h-7 pr-8 text-base font-semibold">{count ? t.learn.after.countTitle : t.learn.after.publishTitle}</h2>
      <p className="text-sm text-pretty break-words text-muted-foreground">
        {count ? t.learn.after.countText(step.preset) : t.learn.after.publishText}
        {count && account.kind === "signedOut" && ` ${t.learn.after.countSignIn}`}
      </p>
      <div className="mt-4 flex flex-wrap items-center gap-2">
        <Button ref={first} size="sm" onClick={() => (count ? agree(true) : setPublishing(true))}>
          {count ? t.learn.after.count : t.learn.after.publish}
        </Button>
        <Button size="sm" variant="ghost" onClick={() => (count ? agree(false) : onDone())}>
          {count ? t.learn.after.dontCount : t.learn.later}
        </Button>
      </div>
      {publishing && step.kind === "publish" && (
        <PublishDialog from={{ changes: step.origin.changes, ...draftOf(record, step.origin) }} onClose={onDone} onPublished={() => undefined} />
      )}
    </div>
  );
}
