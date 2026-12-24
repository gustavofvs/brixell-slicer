"use client";

import { useEffect, useRef, useState, type CSSProperties } from "react";
import { say } from "@/lib/format";
import type { Lang } from "@/lib/site";

const LAYERS = 26;
/** Width of a part at a height from 0 to 1. */
const SHAPES = {
  vase: (h: number) => 0.56 + 0.3 * Math.sin(h * 3.6 + 0.3) - 0.16 * h,
  pot: (h: number) => 0.52 + 0.36 * h,
  cone: (h: number) => 0.94 - 0.8 * h,
} as const;
type Shape = keyof typeof SHAPES;
interface Order {
  id: number;
  shape: Shape;
  color: string;
}
const SAMPLES: [Shape, string][] = [
  ["vase", "#ff6444"],
  ["pot", "#35cdb4"],
  ["cone", "#ffb800"],
  ["vase", "#4f97ff"],
];

function Part({ order, layers }: { order: Order; layers: number }) {
  return (
    <span className="part" style={{ "--c": order.color } as CSSProperties}>
      {Array.from({ length: LAYERS }, (_, i) => (
        <i key={i} data-on={i < layers || undefined} style={{ width: `${SHAPES[order.shape](i / (LAYERS - 1)) * 100}%` }} />
      ))}
    </span>
  );
}

/** A toy of what the ERP will do: an order comes in, waits, prints and goes to the packing table. */
export function Orders({ lang }: { lang: Lang }) {
  const t = say(lang);
  const names = { vase: t("Vaso", "Vase"), pot: t("Pote", "Pot"), cone: t("Cone", "Cone") };
  const root = useRef<HTMLDivElement>(null);
  const [seen, setSeen] = useState(false);
  const [{ queue, now, layers, done }, set] = useState<{ count: number; queue: Order[]; now: Order | null; layers: number; done: Order[] }>({ count: 0, queue: [], now: null, layers: 0, done: [] });
  const sell = () =>
    set((s) => {
      if (s.queue.length > 3) return s;
      const [shape, color] = SAMPLES[s.count % SAMPLES.length]!;
      return { ...s, count: s.count + 1, queue: [...s.queue, { id: s.count + 1, shape, color }] };
    });
  useEffect(() => {
    const watch = new IntersectionObserver(([e]) => setSeen(!!e?.isIntersecting), { threshold: 0.4 });
    watch.observe(root.current!);
    return () => watch.disconnect();
  }, []);
  const busy = now !== null || queue.length > 0;
  useEffect(() => {
    if (!seen || !busy) return;
    const fast = matchMedia("(prefers-reduced-motion: reduce)").matches;
    const timer = setInterval(
      () =>
        set((s) => {
          if (!s.now) return s.queue.length ? { ...s, now: s.queue[0]!, queue: s.queue.slice(1), layers: 0 } : s;
          if (s.layers < LAYERS) return { ...s, layers: fast ? LAYERS : s.layers + 1 };
          return { ...s, now: null, layers: 0, done: [s.now, ...s.done].slice(0, 3) };
        }),
      fast ? 700 : 190,
    );
    return () => clearInterval(timer);
  }, [seen, busy]);
  // The first order comes in by itself.
  useEffect(() => {
    if (!seen) return;
    const first = setTimeout(() => set((s) => (s.count ? s : { ...s, count: 1, queue: [{ id: 1, shape: "vase", color: "#ff6444" }] })), 500);
    return () => clearTimeout(first);
  }, [seen]);
  const slip = (o: Order) => (
    <li key={o.id} style={{ "--c": o.color } as CSSProperties}>
      <i aria-hidden="true" />
      <strong>{names[o.shape]}</strong>
      <span>
        {t("Pedido", "Order")} {o.id}
      </span>
    </li>
  );
  return (
    <div ref={root} className="orders">
      <div className="orders-lane">
        <h3>{t("Vendeu", "Sold")}</h3>
        <ul className="slips">{queue.map(slip)}</ul>
        <button type="button" className="button" onClick={sell} disabled={queue.length > 3}>
          {t("Simular uma venda", "Simulate a sale")}
        </button>
      </div>
      <div className="orders-print">
        <h3>{t("Imprimindo", "Printing")}</h3>
        <div className="orders-plate">
          {now && <Part key={now.id} order={now} layers={layers} />}
          <b aria-hidden="true" data-on={now ? true : undefined} style={{ "--y": layers / LAYERS } as CSSProperties} />
        </div>
        <p role="status">{now ? `${names[now.shape]}, ${t("pedido", "order")} ${now.id}` : t("Mesa livre", "Plate clear")}</p>
      </div>
      <div className="orders-lane">
        <h3>{t("Embalar", "To pack")}</h3>
        <ul className="slips">{done.map(slip)}</ul>
      </div>
    </div>
  );
}
