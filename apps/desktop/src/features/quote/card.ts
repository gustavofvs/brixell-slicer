import { t } from "@/i18n";
import { lab } from "../slicer/painting/suggest";
import type { QuoteCard } from "./quoteModel";

/** Three times as wide as a phone screen, so the smallest text is as large there as a chat message. */
export const CARD_WIDTH = 1080;
export const PHOTO_HEIGHT = 660;
const HEADER = 124;
const MARGIN = 64;
const MAX_HEIGHT = 2400;

const INK = "#15181e";
const QUIET = "#555c69";
const LINE = "#dfe2e8";
const SANS = '"Inter Variable", -apple-system, "Segoe UI", "Hiragino Sans", "PingFang SC", "Microsoft YaHei", system-ui, sans-serif';
const DISPLAY = `"Funnel Display Variable", ${SANS}`;
const font = (weight: number, size: number, family = SANS) => `${weight} ${size}px ${family}`;

type Ctx = CanvasRenderingContext2D;

/** Words where the language has spaces, characters where it doesn't. */
const pieces = (text: string): string[] =>
  [...new Intl.Segmenter(undefined, { granularity: "word" }).segment(text)].flatMap(({ segment }) => (segment.length > 24 ? [...segment] : [segment]));

/** Breaks a text into lines that fit, and cuts it with "…" after `most`. */
export function wrap(measure: (text: string) => number, text: string, width: number, most: number): string[] {
  const lines: string[] = [];
  let line = "";
  for (const piece of pieces(text.replace(/\s+/g, " ").trim())) {
    if (line && measure((line + piece).trimEnd()) > width) {
      lines.push(line.trimEnd());
      line = piece.trimStart();
    } else line += piece;
  }
  if (line.trim()) lines.push(line.trimEnd());
  if (lines.length <= most) return lines;
  let last = `${lines[most - 1]}`;
  while (last && measure(`${last}…`) > width) last = last.slice(0, -1).trimEnd();
  return [...lines.slice(0, most - 1), `${last}…`];
}

/** Writes lines from the top of `y` and returns where the next thing starts. */
function write(ctx: Ctx, text: string, x: number, y: number, { face, size, color = INK, width, most = 1, leading = 1.25 }: { face: string; size: number; color?: string; width: number; most?: number; leading?: number }): number {
  ctx.font = face;
  ctx.fillStyle = color;
  ctx.textBaseline = "alphabetic";
  const lines = wrap((s) => ctx.measureText(s).width, text, width, most);
  lines.forEach((l, i) => ctx.fillText(l, x, y + size * (0.95 + i * leading)));
  return y + lines.length * size * leading;
}

/** The largest size, up to `size`, at which the text fits on one line. */
function fitted(ctx: Ctx, text: string, weight: number, size: number, width: number): number {
  ctx.font = font(weight, size, DISPLAY);
  return Math.max(44, Math.min(size, Math.floor((size * width) / Math.max(1, ctx.measureText(text).width))));
}

/** A backdrop with a breath of the piece's color, dark enough for a white piece and light enough for a black one. */
function backdrop(ctx: Ctx, color: string | undefined) {
  const [l, a, b] = lab(color ?? "#8d939c");
  const tint = Math.min(1, Math.hypot(a, b) / 0.12);
  const hue = (Math.atan2(b, a) * 180) / Math.PI;
  const light = l > 0.85 ? 0.8 : 0.9;
  const paint = ctx.createRadialGradient(CARD_WIDTH / 2, PHOTO_HEIGHT * 0.55, 60, CARD_WIDTH / 2, PHOTO_HEIGHT * 0.55, CARD_WIDTH * 0.75);
  // A webview without oklch keeps the plain grey.
  ctx.fillStyle = "#e4e7ec";
  try {
    paint.addColorStop(0, `oklch(${light + 0.06} ${0.02 * tint} ${hue})`);
    paint.addColorStop(1, `oklch(${light - 0.02} ${0.045 * tint} ${hue})`);
    ctx.fillStyle = paint;
  } catch {
    // Keeps the grey.
  }
  ctx.fillRect(0, 0, CARD_WIDTH, PHOTO_HEIGHT);
}

export function loadPicture(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error("not a picture"));
    img.src = src;
  });
}

/** The fonts of the card are only fetched when something uses them. */
export const cardFonts = () => Promise.all([font(400, 36), font(600, 36), font(700, 60, DISPLAY)].map((f) => document.fonts.load(f).catch(() => [])));

/** Draws the quote as one picture. Only what is in the card is ever on it. */
export function drawCard(card: QuoteCard, photo: HTMLCanvasElement | null, logo: HTMLImageElement | null): HTMLCanvasElement {
  const sheet = document.createElement("canvas");
  sheet.width = CARD_WIDTH;
  sheet.height = MAX_HEIGHT;
  const ctx = sheet.getContext("2d")!;
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, sheet.width, sheet.height);
  backdrop(ctx, card.swatches[0]);
  if (photo) ctx.drawImage(photo, 0, HEADER - 24);

  // Who is selling, over the picture.
  const inner = CARD_WIDTH - MARGIN * 2;
  const middle = 36 + 44;
  let x = MARGIN;
  if (logo) {
    const scale = Math.min(88 / logo.height, 240 / logo.width);
    const [w, h] = [logo.width * scale, logo.height * scale];
    ctx.drawImage(logo, x, middle - h / 2, w, h);
    x += w + 24;
  }
  ctx.textBaseline = "middle";
  ctx.font = font(600, 36);
  ctx.textAlign = "right";
  ctx.fillStyle = card.shop || logo ? QUIET : INK;
  ctx.fillText(t.quote.heading, CARD_WIDTH - MARGIN, middle);
  const taken = ctx.measureText(t.quote.heading).width + 40;
  ctx.textAlign = "left";
  if (card.shop) {
    ctx.fillStyle = INK;
    ctx.font = font(700, 42, DISPLAY);
    const [shop = ""] = wrap((s) => ctx.measureText(s).width, card.shop, CARD_WIDTH - MARGIN - taken - x, 1);
    ctx.fillText(shop, x, middle);
  }

  let y = PHOTO_HEIGHT + 44;
  y = write(ctx, card.name, MARGIN, y, { face: font(700, 62, DISPLAY), size: 62, width: inner, most: 2, leading: 1.12 }) + 10;
  y = write(ctx, [card.size, card.material].filter(Boolean).join("  ·  "), MARGIN, y, { face: font(400, 36), size: 36, color: QUIET, width: inner, most: 2 });
  if (card.colors || card.swatches.length > 0) {
    y += 14;
    let at = MARGIN + 18;
    for (const color of card.swatches.slice(0, 8)) {
      ctx.beginPath();
      ctx.arc(at, y + 22, 17, 0, Math.PI * 2);
      ctx.fillStyle = color;
      ctx.fill();
      ctx.lineWidth = 2;
      ctx.strokeStyle = "rgba(21, 24, 30, 0.22)";
      ctx.stroke();
      at += 46;
    }
    const from = card.swatches.length > 0 ? at - 8 : MARGIN;
    y = Math.max(y + 46, write(ctx, card.colors, from, y, { face: font(400, 36), size: 36, color: QUIET, width: CARD_WIDTH - MARGIN - from, most: 2 }));
  }

  y += 28;
  ctx.fillStyle = LINE;
  ctx.fillRect(MARGIN, y, inner, 2);
  y += 34;

  // The price on the left, when it is ready on the right.
  const right = 660;
  const left = right - MARGIN - 32;
  write(ctx, card.amount, MARGIN, y, { face: font(400, 36), size: 36, color: QUIET, width: left });
  write(ctx, t.quote.readyIn, right, y, { face: font(400, 36), size: 36, color: QUIET, width: CARD_WIDTH - MARGIN - right });
  const top = y + 48;
  const size = fitted(ctx, card.price, 700, 104, left);
  ctx.font = font(700, size, DISPLAY);
  ctx.fillStyle = INK;
  ctx.textBaseline = "alphabetic";
  ctx.fillText(card.price, MARGIN - 4, top + 88);
  ctx.font = font(700, fitted(ctx, card.ready, 700, 60, CARD_WIDTH - MARGIN - right), DISPLAY);
  ctx.fillText(card.ready, right, top + 88);
  const below = top + 112;
  const eachEnd = card.each ? write(ctx, card.each, MARGIN, below, { face: font(400, 36), size: 36, color: QUIET, width: left, most: 2 }) : below;
  const yesEnd = write(ctx, t.quote.afterYes, right, below, { face: font(400, 36), size: 36, color: QUIET, width: CARD_WIDTH - MARGIN - right, most: 2 });
  y = Math.max(eachEnd, yesEnd) + 28;

  ctx.fillStyle = LINE;
  ctx.fillRect(MARGIN, y, inner, 2);
  y += 30;
  if (card.note) y = write(ctx, card.note, MARGIN, y, { face: font(400, 36), size: 36, width: inner, most: 5 }) + 10;
  y = write(ctx, card.valid, MARGIN, y, { face: font(400, 36), size: 36, color: QUIET, width: inner, most: 2 });

  const out = document.createElement("canvas");
  out.width = CARD_WIDTH;
  out.height = Math.min(MAX_HEIGHT, Math.ceil(y + 52));
  out.getContext("2d")!.drawImage(sheet, 0, 0);
  return out;
}

/** A logo small enough to keep: what the card shows, no more. */
export async function shrinkLogo(file: Blob): Promise<string> {
  const url = URL.createObjectURL(file);
  try {
    const img = await loadPicture(url);
    // A drawing without a size of its own.
    const [w, h] = [img.naturalWidth || 480, img.naturalHeight || 480];
    const scale = Math.min(1, 480 / w, 176 / h);
    const out = document.createElement("canvas");
    out.width = Math.max(1, Math.round(w * scale));
    out.height = Math.max(1, Math.round(h * scale));
    out.getContext("2d")!.drawImage(img, 0, 0, out.width, out.height);
    return out.toDataURL("image/png");
  } finally {
    URL.revokeObjectURL(url);
  }
}
