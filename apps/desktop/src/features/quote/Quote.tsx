import { useEffect, useMemo, useRef, useState } from "react";
import { save } from "@tauri-apps/plugin-dialog";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { DialogBody, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input, inputClass } from "@/components/ui/input";
import { InlineLoader } from "@/components/ui/LoadingIndicator";
import { t } from "@/i18n";
import { currencySymbol, useCurrency } from "@/lib/currency";
import { formatDuration, formatList, formatMoney, formatNumber } from "@/lib/format";
import { cn } from "@/lib/utils";
import { pluginApi } from "../plugins/api";
import { api, asAppError } from "../slicer/api";
import { errorMessage } from "../slicer/errors";
import { useSlicer } from "../slicer/SlicerContext";
import { isStartingCost } from "../slicer/state";
import { NumberField } from "../slicer/ui/NumberField";
import { useShell } from "../slicer/ui/ShellContext";
import { CARD_WIDTH, cardFonts, drawCard, loadPicture, PHOTO_HEIGHT, shrinkLogo } from "./card";
import { ErpOrder } from "./ErpOrder";
import { photographPieces } from "./photo";
import { accountOf, batchOf, cardOf, closeQuote, colorNames, daysFor, loadTaste, messageOf, saveTaste, sizeText, type Batch, type QuoteTaste } from "./quoteModel";

const LABEL = "text-sm font-medium";
const MAX_QUANTITY = 9999;

export default function Quote() {
  const { state } = useSlicer();
  const batch = batchOf(state);
  const [taste, setTaste] = useState<QuoteTaste>(loadTaste);
  useEffect(() => saveTaste(taste), [taste]);
  const change = (patch: Partial<QuoteTaste>) => setTaste((now) => ({ ...now, ...patch }));

  if (!batch) {
    return (
      <div data-short className="flex min-h-0 flex-col">
        <DialogHeader>
          <DialogTitle>{t.quote.title}</DialogTitle>
          <DialogDescription>{t.quote.notSliced}</DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button onClick={closeQuote}>{t.common.close}</Button>
        </DialogFooter>
      </div>
    );
  }
  // Prices that came with the app would make a quote that looks right and isn't.
  if (isStartingCost(state.cost) && !taste.costsChecked) return <CostsFirst onDone={() => change({ costsChecked: true })} />;
  return <Editor batch={batch} taste={taste} change={change} />;
}

/** The numbers that weigh most, asked once. The rest is in the settings. */
function CostsFirst({ onDone }: { onDone: () => void }) {
  const { state, actions } = useSlicer();
  const { currency } = useCurrency();
  const shell = useShell();
  const symbol = currencySymbol(currency);
  const { cost } = state;
  return (
    <div data-short className="flex min-h-0 flex-col">
      <DialogHeader>
        <DialogTitle>{t.quote.costsTitle}</DialogTitle>
        <DialogDescription>{t.quote.costsText}</DialogDescription>
      </DialogHeader>
      <DialogBody>
        <div className="grid grid-cols-2 items-end gap-x-4 gap-y-5">
          <NumberField label={t.quote.perKg} unit={symbol} min={0} value={cost.pricePerKg[0] ?? 0} onCommit={(v) => actions.setCost({ ...cost, pricePerKg: cost.pricePerKg.map(() => v) })} />
          <NumberField label={t.appSettings.energyPrice} unit={symbol} min={0} value={cost.energyPriceKwh} onCommit={(v) => actions.setCost({ ...cost, energyPriceKwh: v })} />
          <NumberField label={t.appSettings.printerPrice} unit={symbol} min={0} value={cost.printerPrice} onCommit={(v) => actions.setCost({ ...cost, printerPrice: v })} />
          <NumberField label={t.appSettings.printerWatts} unit="W" min={0} value={cost.printerWatts} onCommit={(v) => actions.setCost({ ...cost, printerWatts: v })} />
        </div>
      </DialogBody>
      <DialogFooter>
        <Button
          variant="ghost"
          onClick={() => {
            closeQuote();
            shell.openSettings("costs");
          }}
        >
          {t.quote.allCosts}
        </Button>
        <Button onClick={onDone}>{t.quote.costsRight}</Button>
      </DialogFooter>
    </div>
  );
}

function Editor({ batch, taste, change }: { batch: Batch; taste: QuoteTaste; change: (patch: Partial<QuoteTaste>) => void }) {
  const { state } = useSlicer();
  const { currency } = useCurrency();
  const shell = useShell();
  const symbol = currencySymbol(currency);
  const q = t.quote;

  const swatches = batch.slots.map((s) => state.slots[s - 1]?.color ?? "#cccccc");
  const material = [...new Set(batch.slots.map((s) => state.setup?.filaments.find((f) => f.name === state.slots[s - 1]?.filament)?.material ?? "").filter(Boolean))];
  const [name, setName] = useState(batch.name);
  const [colors, setColors] = useState(() => colorNames(swatches));
  const [quantity, setQuantity] = useState(batch.made);
  // Typed over the suggestion; a new quantity makes both suggestions again.
  const [typedPrice, setTypedPrice] = useState<number | null>(null);
  const [typedDays, setTypedDays] = useState<number | null>(null);

  const account = accountOf(batch, quantity, taste);
  const suggestedDays = daysFor(batch, quantity, taste);
  const price = typedPrice ?? account.price;
  const days = typedDays ?? suggestedDays;
  const gain = price - account.cost;
  const size = sizeText(batch.size);
  const card = cardOf(batch, { name, size: batch.perSet > 1 ? q.largest(size) : size, material: formatList(material), colors, swatches, quantity, price, days }, taste);

  const [turned, setTurned] = useState(0);
  const { canvas, failed } = useCard(card, batch, state.slots.map((s) => s.color), turned);
  const [busy, setBusy] = useState(false);
  const run = async (work: () => Promise<string | null>) => {
    setBusy(true);
    try {
      const done = await work();
      if (done) toast.success(done);
    } catch (err) {
      toast.error(errorMessage(asAppError(err)));
    } finally {
      setBusy(false);
    }
  };
  const copyImage = () =>
    run(async () => {
      await api.copyPicture(canvas!.getContext("2d")!.getImageData(0, 0, canvas!.width, canvas!.height));
      return q.imageCopied;
    });
  const copyText = () =>
    run(async () => {
      await api.copyText(messageOf(card));
      return q.textCopied;
    });
  const saveImage = () =>
    run(async () => {
      const path = await save({ defaultPath: `${q.fileName} ${name.replace(/[\\/:*?"<>|]/g, " ").trim()}`.trim() + ".png", filters: [{ name: "PNG", extensions: ["png"] }] });
      if (!path) return null;
      const blob = await new Promise<Blob | null>((resolve) => canvas!.toBlob(resolve, "image/png"));
      await pluginApi.writeFile(path, new Uint8Array(await blob!.arrayBuffer()));
      return q.imageSaved;
    });

  return (
    <div className="grid min-h-0 flex-1 grid-cols-[minmax(0,1fr)_minmax(0,500px)]">
      <section className="flex min-h-0 flex-col items-center justify-center gap-3 bg-foreground/[0.035] p-6 dark:bg-foreground/[0.07]">
        <CardPicture canvas={canvas} label={q.picture(card.name, card.price, card.ready)} />
        {canvas && !failed && (
          <Button variant="ghost" size="sm" className="shrink-0" onClick={() => setTurned(turned + 1)}>
            {q.turn}
          </Button>
        )}
      </section>

      <section className="flex min-h-0 flex-col">
        <DialogHeader>
          <DialogTitle>{q.title}</DialogTitle>
          <DialogDescription>{batch.plates.ready < batch.plates.all ? t.plates.total.partial(batch.plates.ready, batch.plates.all) : q.description}</DialogDescription>
        </DialogHeader>

        <DialogBody className="flex flex-col gap-6">
          <div className="flex flex-col gap-3">
            <Field label={q.name}>
              <Input value={name} maxLength={80} onChange={(e) => setName(e.target.value)} />
            </Field>
            <div className="grid grid-cols-[1fr_2fr] gap-3">
              <NumberField
                label={batch.perSet > 1 ? q.sets : q.quantity}
                digits={0}
                min={1}
                max={MAX_QUANTITY}
                value={quantity}
                onCommit={(v) => {
                  setQuantity(Math.round(v));
                  setTypedPrice(null);
                  setTypedDays(null);
                }}
              />
              <label className="flex min-w-0 flex-col gap-1 text-xs text-muted-foreground">
                {q.colors}
                <Input className="h-8 rounded-lg" value={colors} maxLength={80} onChange={(e) => setColors(e.target.value)} />
              </label>
            </div>
          </div>

          <div className="flex flex-col gap-3">
            <div className="flex items-baseline justify-between gap-3">
              <h3 className={LABEL}>{q.price}</h3>
              <span className="text-xs text-muted-foreground">{q.onlyYou}</span>
            </div>
            <div className="rounded-2xl bg-foreground/[0.04] px-4 py-3 text-sm">
              <div className="flex items-baseline justify-between gap-3">
                <span>
                  {q.printing}{" "}
                  <button
                    type="button"
                    className="rounded text-xs font-medium text-primary underline-offset-2 outline-none hover:underline focus-visible:outline-2 focus-visible:outline-ring"
                    onClick={() => {
                      closeQuote();
                      shell.openSettings("costs");
                    }}
                  >
                    {q.changeCosts}
                  </button>
                </span>
                <span className="tabular-nums">{formatMoney(account.printing)}</span>
              </div>
              <div className="mt-3 grid grid-cols-3 items-end gap-3">
                <NumberField label={q.labour} unit={symbol} min={0} value={taste.labour} onCommit={(labour) => change({ labour })} />
                <NumberField label={q.packaging} unit={symbol} min={0} value={taste.packaging} onCommit={(packaging) => change({ packaging })} />
                <NumberField
                  label={q.profit}
                  unit="%"
                  digits={0}
                  min={0}
                  max={10000}
                  value={taste.profit}
                  onCommit={(profit) => {
                    change({ profit });
                    setTypedPrice(null);
                  }}
                />
              </div>
              <div className="mt-3 flex items-baseline justify-between gap-3 border-t border-border/60 pt-3">
                <span>{q.cost}</span>
                <span className="tabular-nums">{formatMoney(account.cost)}</span>
              </div>
            </div>
            <div className="flex items-end gap-4">
              <NumberField label={q.finalPrice} className="w-40 [&_input]:font-semibold" unit={symbol} min={0} value={price} onCommit={(v) => setTypedPrice(v === account.price ? null : v)} />
              <p aria-live="polite" className={cn("min-w-0 flex-1 pb-1.5 text-sm text-pretty", gain < 0 && "text-destructive")}>
                {gain < 0 ? q.loss(formatMoney(-gain)) : q.gain(formatMoney(gain), account.cost > 0 ? formatNumber((gain / account.cost) * 100) : null)}{" "}
                {typedPrice !== null && <Again onClick={() => setTypedPrice(null)}>{q.useSuggested(formatMoney(account.price))}</Again>}
              </p>
            </div>
          </div>

          <div className="flex flex-col gap-3">
            <h3 className={LABEL}>{q.deadline}</h3>
            <div className="grid grid-cols-2 items-end gap-3">
              <NumberField label={q.daysToFinish} digits={0} min={1} max={999} value={days} onCommit={(v) => setTypedDays(Math.round(v) === suggestedDays ? null : Math.round(v))} />
              <NumberField label={q.validDays} digits={0} min={1} max={365} value={taste.validDays} onCommit={(v) => change({ validDays: Math.round(v) })} />
              <NumberField
                label={q.hoursPerDay}
                unit="h"
                digits={0}
                min={1}
                max={24}
                value={taste.hoursPerDay}
                onCommit={(hoursPerDay) => {
                  change({ hoursPerDay });
                  setTypedDays(null);
                }}
              />
              <NumberField
                label={q.slackDays}
                digits={0}
                min={0}
                max={365}
                value={taste.slackDays}
                onCommit={(v) => {
                  change({ slackDays: Math.round(v) });
                  setTypedDays(null);
                }}
              />
            </div>
            <p className="text-sm text-muted-foreground">
              {q.printTime(formatDuration((batch.seconds * quantity) / batch.made))} {typedDays !== null && <Again onClick={() => setTypedDays(null)}>{q.useDays(suggestedDays)}</Again>}
            </p>
          </div>

          <div className="flex flex-col gap-3">
            <h3 className={LABEL}>{q.shopTitle}</h3>
            <Shop taste={taste} change={change} />
            <Field label={q.note}>
              <textarea className={`${inputClass} h-16 resize-none py-2`} value={taste.note} maxLength={240} placeholder={q.noteExample} onChange={(e) => change({ note: e.target.value })} />
            </Field>
          </div>

          <ErpOrder batch={batch} name={name} colors={colors} quantity={quantity} price={price} days={days} />
        </DialogBody>

        <DialogFooter>
          <Button variant="ghost" disabled={!canvas || busy} onClick={() => void saveImage()}>
            {q.saveImage}
          </Button>
          <Button variant="ghost" disabled={busy} onClick={() => void copyText()}>
            {q.copyText}
          </Button>
          <Button disabled={!canvas || busy} onClick={() => void copyImage()}>
            {q.copyImage}
          </Button>
          {failed && <p className="basis-full text-right text-sm text-muted-foreground">{q.noPhoto}</p>}
        </DialogFooter>
      </section>
    </div>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="flex min-w-0 flex-col gap-1 text-xs text-muted-foreground">
      {label}
      {children}
    </label>
  );
}

function Again({ onClick, children }: { onClick: () => void; children: React.ReactNode }) {
  return (
    <button type="button" onClick={onClick} className="rounded font-medium text-primary underline-offset-2 outline-none hover:underline focus-visible:outline-2 focus-visible:outline-ring">
      {children}
    </button>
  );
}

function Shop({ taste, change }: { taste: QuoteTaste; change: (patch: Partial<QuoteTaste>) => void }) {
  const picker = useRef<HTMLInputElement>(null);
  return (
    <div className="flex items-end gap-3">
      <div className="min-w-0 flex-1">
        <Field label={t.quote.shop}>
          <Input value={taste.shop} maxLength={40} onChange={(e) => change({ shop: e.target.value })} />
        </Field>
      </div>
      {taste.logo && <img src={taste.logo} alt={t.quote.logo} className="h-9 max-w-24 rounded-lg bg-white object-contain p-1" />}
      <input
        ref={picker}
        type="file"
        accept="image/png,image/jpeg,image/webp,image/svg+xml"
        className="hidden"
        onChange={(e) => {
          const file = e.target.files?.[0];
          e.target.value = "";
          if (file)
            void shrinkLogo(file).then(
              (logo) => change({ logo }),
              () => toast.error(t.quote.badLogo),
            );
        }}
      />
      {taste.logo ? (
        <Button variant="ghost" onClick={() => change({ logo: null })}>
          {t.quote.removeLogo}
        </Button>
      ) : (
        <Button variant="secondary" onClick={() => picker.current?.click()}>
          {t.quote.addLogo}
        </Button>
      )}
    </div>
  );
}

/** The picture as it will be sent, drawn again as the quote changes. */
function useCard(card: ReturnType<typeof cardOf>, batch: Batch, slotColors: string[], turned: number) {
  const [photo, setPhoto] = useState<HTMLCanvasElement | "failed" | null>(null);
  const [fonts, setFonts] = useState(false);
  const [logo, setLogo] = useState<{ src: string; img: HTMLImageElement } | null>(null);
  useEffect(() => void cardFonts().then(() => setFonts(true)), []);
  // The parts don't change while this window is open, only the side they are seen from.
  const [subject] = useState({ batch, slotColors });
  useEffect(() => {
    let alive = true;
    photographPieces(subject.batch, subject.slotColors, CARD_WIDTH, PHOTO_HEIGHT - 110, turned).then(
      (picture) => alive && setPhoto(picture),
      (err: unknown) => {
        // A quote without the photo is still a quote.
        console.warn("no photo of the pieces", err);
        if (alive) setPhoto("failed");
      },
    );
    return () => {
      alive = false;
    };
  }, [subject, turned]);
  useEffect(() => {
    if (!card.logo) return;
    let alive = true;
    const src = card.logo;
    loadPicture(src).then(
      (img) => alive && setLogo({ src, img }),
      () => {},
    );
    return () => {
      alive = false;
    };
  }, [card.logo]);

  const words = JSON.stringify(card);
  const canvas = useMemo(
    () => (fonts && photo ? drawCard(JSON.parse(words) as typeof card, photo === "failed" ? null : photo, logo?.src === card.logo ? (logo?.img ?? null) : null) : null),
    [fonts, photo, logo, words, card.logo],
  );
  return { canvas, failed: photo === "failed" };
}

function CardPicture({ canvas, label }: { canvas: HTMLCanvasElement | null; label: string }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el || !canvas) return;
    el.width = canvas.width;
    el.height = canvas.height;
    el.getContext("2d")!.drawImage(canvas, 0, 0);
  }, [canvas]);
  if (!canvas) return <InlineLoader label={t.quote.drawing} />;
  return <canvas ref={ref} role="img" aria-label={label} className="min-h-0 max-w-full rounded-2xl object-contain shadow-card" />;
}
