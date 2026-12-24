import { useEffect, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input, inputClass } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { t } from "@/i18n/pt-BR";
import { cn } from "@/lib/utils";
import { useBrixellAccount } from "../accounts/BrixellAccount";
import { BrixellCard } from "../accounts/BrixellCard";
import { asAppError } from "../slicer/api";
import { errorMessage } from "../slicer/errors";
import { useSlicer } from "../slicer/SlicerContext";
import type { AppError } from "../slicer/types";
import { communityApi, type Changes } from "./api";
import { useOpenCreator } from "./shownCreator";
import { labelOf, shortName, valueOf } from "./format";

const NONE = "none";
/** Which field an error is about; the rest go under the form. */
const FIELD: Record<string, "username" | "name" | "description" | undefined> = {
  communityAuthor: "username",
  communityName: "name",
  communityReplace: "name",
  communityDescription: "description",
};

interface Props {
  /** Settings of a print that came out well, instead of the ones on the plate. */
  from?: { changes: Changes; name: string; description: string };
  onClose: () => void;
  onPublished: () => void;
}

/** Shares settings with everyone: the ones now on the plate, or the ones of a print. */
export function PublishDialog({ from, onClose, onPublished }: Props) {
  const { account, setUsername } = useBrixellAccount();
  const { state } = useSlicer();
  const { setup, process, overrides, slots, tuning } = state;
  const openCreator = useOpenCreator();
  const filaments = from ? (from.changes.filament ? [from.changes.filament.base] : []) : [...new Set(slots.map((s) => s.filament))];
  const [filament, setFilament] = useState(filaments[0] ?? NONE);
  const [found, setFound] = useState<{ changes: Changes | null; error: AppError | null } | null>(null);
  const [username, setName_] = useState("");
  const [name, setName] = useState(from?.name ?? "");
  const [description, setDescription] = useState(from?.description ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<AppError | null>(null);
  /** The name the server said is already used, which publishing again would update. */
  const [taken, setTaken] = useState<string | null>(null);

  const signedIn = account.kind === "signedIn";
  const needsName = signedIn && !account.username;
  const machine = setup?.machine.name;

  useEffect(() => {
    if (from || !signedIn || !machine) return;
    let live = true;
    communityApi.changes({ machine, process, overrides, filament: filament === NONE ? null : filament, tuning: tuning[filament] }).then(
      (changes) => live && setFound({ changes, error: null }),
      (e: unknown) => live && setFound({ changes: null, error: asAppError(e) }),
    );
    return () => {
      live = false;
    };
  }, [from, signedIn, machine, process, overrides, filament, tuning]);

  const changes = from ? { ...from.changes, filament: filament === NONE ? null : from.changes.filament } : (found?.changes ?? null);
  const replace = taken !== null && taken === name.trim();

  const changed: [string, unknown][] = [...Object.entries(changes?.process.values ?? {}), ...Object.entries(changes?.filament?.values ?? {})];
  const failure = found?.error ?? error;
  const field = failure ? FIELD[failure.code] : undefined;
  // A taken name is about the public name while it is being picked.
  const wrong = failure?.code === "accountTaken" && needsName ? "username" : field;
  const message = failure ? errorMessage(failure) : null;

  const publish = async () => {
    if (!changes) return;
    setBusy(true);
    setError(null);
    try {
      if (needsName) await setUsername(username);
      await communityApi.publish(changes, name, description, replace);
      const me = (signedIn && account.username) || username;
      toast.success(t.community.published, { duration: 10_000, action: { label: t.community.myPage, onClick: () => openCreator(me) } });
      onPublished();
      onClose();
    } catch (e) {
      const why = asAppError(e);
      if (why.code === "communityReplace") setTaken(name.trim());
      setError(why);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open onOpenChange={(o) => !o && !busy && onClose()}>
      <DialogContent className="max-w-lg" closeLabel={t.community.close}>
        <DialogHeader>
          <DialogTitle>{t.community.publishTitle}</DialogTitle>
          <DialogDescription>{!signedIn ? t.community.signInText : from ? t.community.publishPrintText : t.community.publishText}</DialogDescription>
        </DialogHeader>
        {!signedIn ? (
          <DialogBody className="pb-6">
            <BrixellCard />
          </DialogBody>
        ) : (
          <form
            className="flex min-h-0 flex-1 flex-col"
            onSubmit={(e) => {
              e.preventDefault();
              void publish();
            }}
          >
            <DialogBody className="flex flex-col gap-4">
              {needsName && (
                <Field id="publish-user" label={t.community.username} hint={t.community.usernameHint} error={wrong === "username" ? message : null}>
                  {(aria) => (
                    <Input {...aria} value={username} maxLength={24} autoComplete="off" spellCheck={false} onChange={(e) => setName_(e.target.value.toLowerCase())} />
                  )}
                </Field>
              )}
              <Field id="publish-name" label={t.community.name} error={wrong === "name" ? message : null}>
                {(aria) => <Input {...aria} value={name} maxLength={50} placeholder={t.community.namePlaceholder} onChange={(e) => setName(e.target.value)} />}
              </Field>
              <Field id="publish-text" label={t.community.description} error={wrong === "description" ? message : null}>
                {(aria) => (
                  <textarea
                    {...aria}
                    value={description}
                    maxLength={600}
                    rows={3}
                    placeholder={t.community.descriptionPlaceholder}
                    onChange={(e) => setDescription(e.target.value)}
                    className={cn(inputClass, "h-auto resize-none py-2")}
                  />
                )}
              </Field>
              <div className="flex flex-col gap-1.5">
                <span id="publish-filament" className="text-sm font-medium">
                  {t.community.filament}
                </span>
                <Select value={filament} onValueChange={setFilament}>
                  <SelectTrigger aria-labelledby="publish-filament">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {filaments.map((f) => (
                      <SelectItem key={f} value={f}>
                        {shortName(f)}
                      </SelectItem>
                    ))}
                    <SelectItem value={NONE}>{t.community.noFilament}</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              {changes &&
                (changed.length > 0 ? (
                  <details className="rounded-2xl bg-foreground/[0.04] px-4 py-3 text-sm">
                    <summary className="cursor-pointer font-medium">{t.community.changes(changed.length)}</summary>
                    <ul className="mt-2 flex flex-col gap-1 text-xs">
                      {changed.map(([id, value]) => (
                        <li key={id} className="flex justify-between gap-4">
                          <span className="text-muted-foreground">{labelOf(id)}</span>
                          <span className="font-medium tabular-nums">{valueOf(id, value, setup?.settings)}</span>
                        </li>
                      ))}
                    </ul>
                  </details>
                ) : (
                  <p role="status" className="text-sm text-muted-foreground">
                    {t.errors.communityNothing}
                  </p>
                ))}
              {message && !wrong && (
                <p role="alert" className="text-sm text-destructive">
                  {message}
                </p>
              )}
            </DialogBody>
            <DialogFooter>
              <Button type="button" variant="ghost" disabled={busy} onClick={onClose}>
                {t.community.cancel}
              </Button>
              <Button type="submit" disabled={busy || changed.length === 0 || name.trim() === "" || description.trim() === "" || (needsName && username === "")}>
                {busy ? t.community.sending : replace ? t.community.sendReplace : t.community.send}
              </Button>
            </DialogFooter>
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
}

interface FieldAria {
  id: string;
  "aria-invalid": boolean;
  "aria-describedby": string | undefined;
}

function Field({ id, label, hint, error, children }: { id: string; label: string; hint?: string; error: string | null; children: (aria: FieldAria) => React.ReactNode }) {
  const note = error ?? hint;
  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={id} className="text-sm font-medium">
        {label}
      </label>
      {children({ id, "aria-invalid": error !== null, "aria-describedby": note ? `${id}-note` : undefined })}
      {note && (
        <p id={`${id}-note`} role={error ? "alert" : undefined} className={cn("text-xs text-muted-foreground", error && "text-destructive")}>
          {note}
        </p>
      )}
    </div>
  );
}
