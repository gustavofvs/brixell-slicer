import { useCallback, useEffect, useId, useRef } from "react";
import { canRefract, useEffects } from "@/lib/effects";
import { lensMap } from "./lens";

const SVG = "http://www.w3.org/2000/svg";
let host: SVGSVGElement | null = null;

/** One hidden drawing holds the filter of every glass piece on screen. */
function filterHost(): SVGSVGElement {
  if (host?.isConnected) return host;
  host = document.createElementNS(SVG, "svg");
  host.setAttribute("aria-hidden", "true");
  host.setAttribute("style", "position:fixed;width:0;height:0;pointer-events:none");
  document.body.append(host);
  return host;
}

function el(name: string, attrs: Record<string, string>): SVGElement {
  const node = document.createElementNS(SVG, name);
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v);
  return node;
}

/**
 * Makes a `glass` element bend what is behind its rim, like a real slab. Returns a ref
 * callback for that element. Does nothing where the engine cannot refract or the user
 * asked for light effects; the CSS look stays.
 */
export function useLens({ bezel = 14, strength = 26, blur = 5 }: { bezel?: number; strength?: number; blur?: number } = {}) {
  const id = `lens-${useId().replace(/[^\w-]/g, "")}`;
  const { level } = useEffects();
  const on = level === "full" && canRefract();
  const cleanup = useRef<(() => void) | null>(null);
  const node = useRef<HTMLElement | null>(null);

  const attach = useCallback(() => {
    cleanup.current?.();
    cleanup.current = null;
    const target = node.current;
    if (!target || !on || typeof ResizeObserver === "undefined") return;
    const image = el("feImage", { x: "0", y: "0", result: "map", preserveAspectRatio: "none" });
    const filter = el("filter", { id, filterUnits: "userSpaceOnUse", primitiveUnits: "userSpaceOnUse", x: "0", y: "0", "color-interpolation-filters": "sRGB" });
    filter.append(image, el("feDisplacementMap", { in: "SourceGraphic", in2: "map", scale: String(strength), xChannelSelector: "R", yChannelSelector: "G" }));
    filterHost().append(filter);
    let last = "";
    let timer = 0;
    const draw = () => {
      const width = target.offsetWidth;
      const height = target.offsetHeight;
      const key = `${width}x${height}`;
      if (!width || !height || key === last) return;
      last = key;
      const radius = Number.parseFloat(getComputedStyle(target).borderTopLeftRadius) || 0;
      const map = lensMap({ width, height, radius, bezel });
      if (!map) return;
      for (const n of [filter, image]) {
        n.setAttribute("width", String(width));
        n.setAttribute("height", String(height));
      }
      image.setAttribute("href", map);
      target.style.backdropFilter = `blur(${blur}px) url(#${id}) saturate(1.5)`;
    };
    const observer = new ResizeObserver(() => {
      window.clearTimeout(timer);
      timer = window.setTimeout(draw, last ? 120 : 0);
    });
    observer.observe(target);
    cleanup.current = () => {
      window.clearTimeout(timer);
      observer.disconnect();
      filter.remove();
      target.style.backdropFilter = "";
    };
  }, [on, id, bezel, strength, blur]);

  useEffect(() => {
    attach();
    return () => cleanup.current?.();
  }, [attach]);

  return useCallback(
    (element: HTMLElement | null) => {
      node.current = element;
      attach();
    },
    [attach],
  );
}
