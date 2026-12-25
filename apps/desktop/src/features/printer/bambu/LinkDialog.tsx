import { Check, Eye, EyeOff, Loader2, RefreshCw } from "@/components/icons";
import { useCallback, useEffect, useId, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { InlineLoader } from "@/components/ui/LoadingIndicator";
import { RadioCard, RadioDot, RadioGroup } from "@/components/ui/radio-group";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { t } from "@/i18n";
import { asAppError } from "../../slicer/api";
import { bambuApi, type BambuModel, type NearbyBambu } from "../bambuApi";
import { rememberPrinter, type CloudPrinter, type LocalControl } from "../cloudApi";
import { errorText } from "../cloudErrorText";
import { ModeGuideButton } from "./ModeGuide";

export interface LinkDialogProps {
  onClose: () => void;
  /** Goes to the live panel. */
  onOpenPanel: () => void;
}

/** Links a Bambu Lab printer: picks it in the network (or types where it is) and proves the code. */
export function LinkDialog({ onClose, onOpenPanel }: LinkDialogProps) {
  const [linked, setLinked] = useState<{ printer: CloudPrinter; control: LocalControl } | null>(null);
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-w-lg" closeLabel={t.bambu.link.close}>
        {linked ? <Linked {...linked} onClose={onClose} onOpenPanel={onOpenPanel} /> : <Form onClose={onClose} onLinked={setLinked} />}
      </DialogContent>
    </Dialog>
  );
}

function Form({ onClose, onLinked }: { onClose: () => void; onLinked: (to: { printer: CloudPrinter; control: LocalControl }) => void }) {
  const tx = t.bambu.link;
  const [nearby, setNearby] = useState<NearbyBambu[] | null>(null);
  const [searching, setSearching] = useState(true);
  const [byHand, setByHand] = useState(false);
  const [serial, setSerial] = useState("");
  const [host, setHost] = useState("");
  const [code, setCode] = useState("");
  const [shown, setShown] = useState(false);
  const [typedSerial, setTypedSerial] = useState("");
  const [model, setModel] = useState("");
  const [models, setModels] = useState<BambuModel[]>([]);
  /** What the printer did not tell and the person has to. */
  const [asks, setAsks] = useState<{ serial: boolean; model: boolean }>({ serial: false, model: false });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const ids = { host: useId(), code: useId(), serial: useId(), codeHint: useId(), hostHint: useId(), serialHint: useId() };
  const alive = useRef(true);

  const search = useCallback(
    () =>
      bambuApi
        .discover()
        .then(
          (found) => {
            if (!alive.current) return;
            const list = found ?? [];
            setNearby(list);
            const known = list.filter((p) => p.model !== null);
            const free = known.filter((p) => !p.linked);
            // With none left to link, the person came to link one again.
            const likely = free.length > 0 ? free : known;
            setSerial((cur) => cur || (likely.length === 1 ? likely[0]!.serial : ""));
          },
          (e: unknown) => {
            if (!alive.current) return;
            setNearby([]);
            setByHand(true);
            setError(errorText(asAppError(e)));
          },
        )
        .finally(() => alive.current && setSearching(false)),
    [],
  );

  useEffect(() => {
    alive.current = true;
    void search();
    void bambuApi.models().then(
      (list) => alive.current && setModels(list ?? []),
      () => undefined,
    );
    return () => {
      alive.current = false;
    };
  }, [search]);

  const picked = byHand ? undefined : nearby?.find((p) => p.serial === serial);
  const where = byHand ? host.trim() : (picked?.host ?? "");
  const ready = where !== "" && code.trim() !== "" && (!asks.serial || typedSerial.trim() !== "") && (!asks.model || model !== "");

  const link = async () => {
    if (!ready || busy) return;
    setBusy(true);
    setError(null);
    try {
      const printer = await bambuApi.link({
        host: where,
        code: code.trim(),
        serial: picked?.serial ?? (typedSerial.trim() || undefined),
        model: model || (picked?.model ?? undefined),
        name: picked?.name || undefined,
      });
      rememberPrinter(printer.id);
      const control = await bambuApi.printerDetail(printer.id).then(
        (d) => d.local?.control ?? "unknown",
        () => "unknown" as const,
      );
      if (alive.current) onLinked({ printer, control });
    } catch (e) {
      if (!alive.current) return;
      const err = asAppError(e);
      if (err.code === "bambuNeedsSerial") setAsks((a) => ({ ...a, serial: true }));
      if (err.code === "bambuNeedsModel") setAsks((a) => ({ ...a, model: true }));
      setError(errorText(err));
      setBusy(false);
    }
  };

  return (
    <form
      className="contents"
      onSubmit={(e) => {
        e.preventDefault();
        void link();
      }}
    >
      <DialogHeader>
        <DialogTitle>{tx.title}</DialogTitle>
        <DialogDescription>{tx.subtitle}</DialogDescription>
      </DialogHeader>
      <DialogBody className="flex flex-col gap-5">
        {byHand ? (
          <Field id={ids.host} label={tx.host} hintId={ids.hostHint} hint={tx.hostHint}>
            <Input
              id={ids.host}
              value={host}
              autoFocus
              spellCheck={false}
              autoComplete="off"
              placeholder="192.168.0.20"
              aria-describedby={ids.hostHint}
              onChange={(e) => setHost(e.target.value)}
            />
          </Field>
        ) : (
          <section className="flex flex-col gap-2">
            <div className="flex min-h-8 items-center justify-between gap-2">
              <h3 className="text-sm font-medium">{tx.found}</h3>
              {!searching && (
                <Button
                  size="sm"
                  variant="ghost"
                  className="-mr-2 text-muted-foreground"
                  onClick={() => {
                    setSearching(true);
                    setError(null);
                    void search();
                  }}
                >
                  <RefreshCw />
                  {tx.searchAgain}
                </Button>
              )}
            </div>
            {nearby && nearby.length > 0 && (
              <RadioGroup value={serial} onValueChange={setSerial} aria-label={tx.found}>
                {nearby.map((p) => (
                  <RadioCard key={p.serial} value={p.serial} disabled={p.model === null} className="flex-row items-center gap-3 disabled:opacity-60">
                    <RadioDot />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm font-medium">{p.name || p.modelName}</span>
                      <span className="block truncate text-xs text-muted-foreground">
                        {p.model === null ? tx.unknownModel : p.modelName} · {p.host}
                      </span>
                    </span>
                    {p.linked && <span className="text-xs text-muted-foreground">{tx.already}</span>}
                  </RadioCard>
                ))}
              </RadioGroup>
            )}
            {searching && <InlineLoader size="sm" label={tx.searching} />}
            {!searching && nearby?.length === 0 && <p className="text-sm text-pretty text-muted-foreground">{tx.none}</p>}
          </section>
        )}
        <Button
          size="sm"
          variant="link"
          className="-mt-2 h-auto self-start px-0"
          onClick={() => {
            setByHand(!byHand);
            setError(null);
          }}
        >
          {byHand ? tx.bySearch : tx.byHand}
        </Button>

        <Field id={ids.code} label={tx.code} hintId={ids.codeHint} hint={tx.codeHint}>
          <div className="relative">
            <Input
              id={ids.code}
              type={shown ? "text" : "password"}
              value={code}
              maxLength={32}
              spellCheck={false}
              autoComplete="off"
              autoCapitalize="off"
              className="pr-10 font-mono"
              aria-describedby={ids.codeHint}
              onChange={(e) => setCode(e.target.value)}
            />
            <Button
              size="icon-sm"
              variant="ghost"
              className="absolute top-1/2 right-1 -translate-y-1/2"
              aria-label={shown ? tx.hideCode : tx.showCode}
              onClick={() => setShown(!shown)}
            >
              {shown ? <EyeOff /> : <Eye />}
            </Button>
          </div>
        </Field>

        {asks.serial && (
          <Field id={ids.serial} label={tx.serial} hintId={ids.serialHint} hint={tx.serialHint}>
            <Input
              id={ids.serial}
              value={typedSerial}
              spellCheck={false}
              autoComplete="off"
              className="font-mono uppercase"
              aria-describedby={ids.serialHint}
              onChange={(e) => setTypedSerial(e.target.value)}
            />
          </Field>
        )}
        {asks.model && (
          <div className="flex flex-col gap-1.5">
            <span className="text-sm font-medium">{tx.model}</span>
            <Select value={model} onValueChange={setModel}>
              <SelectTrigger aria-label={tx.model} className="w-full">
                <SelectValue placeholder={tx.modelPick} />
              </SelectTrigger>
              <SelectContent>
                {models.map((m) => (
                  <SelectItem key={m.code} value={m.code}>
                    {m.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        )}
        {error && (
          <p role="alert" className="text-sm text-pretty text-destructive">
            {error}
          </p>
        )}
      </DialogBody>
      <DialogFooter>
        <Button variant="ghost" onClick={onClose}>
          {tx.cancel}
        </Button>
        <Button type="submit" disabled={!ready || busy}>
          {busy && <Loader2 className="animate-spin" />}
          {busy ? tx.connecting : tx.connect}
        </Button>
      </DialogFooter>
    </form>
  );
}

function Field({ id, label, hint, hintId, children }: { id: string; label: string; hint: string; hintId: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={id} className="text-sm font-medium">
        {label}
      </label>
      {children}
      <p id={hintId} className="text-xs text-pretty text-muted-foreground">
        {hint}
      </p>
    </div>
  );
}

function Linked({ printer, control, onClose, onOpenPanel }: { printer: CloudPrinter; control: LocalControl } & LinkDialogProps) {
  const tx = t.bambu.link;
  return (
    <>
      <DialogHeader>
        <DialogTitle className="flex items-center gap-2">
          <Check aria-hidden="true" className="size-5 text-success" />
          {tx.done(printer.name)}
        </DialogTitle>
        <DialogDescription>{control === "full" ? tx.doneFull : control === "readOnly" ? tx.doneReadOnly : tx.doneUnknown}</DialogDescription>
      </DialogHeader>
      <DialogFooter>
        {control !== "full" && <ModeGuideButton size="default" className="mr-auto" />}
        <Button variant="ghost" onClick={onClose}>
          {tx.close}
        </Button>
        <Button onClick={onOpenPanel}>{tx.openPanel}</Button>
      </DialogFooter>
    </>
  );
}
