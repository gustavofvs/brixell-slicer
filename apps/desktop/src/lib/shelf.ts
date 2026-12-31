const files = import.meta.glob<string>("../assets/shelf/*.webp", { eager: true, query: "?url", import: "default" });
const urlOf = (name: string) => files[`../assets/shelf/${name}.webp`];

/** The plastic of each picture, which also tints the wall behind it. */
const PLASTIC = { orange: "#ee6a2c", cream: "#d9c9a3", blue: "#2f6bea", gray: "#8f98a8", teal: "#25a99a", green: "#3f9d57", purple: "#7a5be0", pink: "#e0608f", yellow: "#efb526", red: "#f0605c" };
const PARTS = { strong: "orange", vase: "cream", smoothTop: "blue", draft: "gray", fit: "teal", texture: "green" } as const;
/** The plugins that ship with the app, by id. */
const PLUGINS: Record<string, keyof typeof PLASTIC | undefined> = {
  supportless: "blue",
  "wavy-walls": "pink",
  "twisted-vase": "purple",
  "box-with-lid": "blue",
  "gentle-start": "green",
  "layer-on-screen": "red",
  "open-off-files": "yellow",
  "print-price": "green",
  "tall-parts": "orange",
};
const INSIDE = ["blue", "orange", "green"] as const;

export interface Picture {
  url: string | undefined;
  /** Color of the plastic. */
  tint: string;
}

/** What a setup says about the print; the shape of a `SharedView`. */
interface Printed {
  setup: { process: { values: Record<string, unknown> } };
  summary: Record<string, unknown>;
}

/** Always the same one for the same id. */
function pick<T>(from: readonly T[], id: string): T {
  let sum = 0;
  for (const c of id) sum = (sum * 31 + c.charCodeAt(0)) >>> 0;
  return from[sum % from.length]!;
}

/** The wall of something that has no picture. */
export const tintOf = (id: string) => pick(Object.values(PLASTIC), id);
/** A plastic's color on the page, faint enough to be the wall behind it. */
export const wallOf = (tint: string) => `color-mix(in oklab, ${tint} var(--shelf-tint), var(--card))`;

const part = (name: keyof typeof PARTS): Picture => ({ url: urlOf(name), tint: PLASTIC[PARTS[name]] });

/**
 * A picture that tells the truth about a setup. Ours have their own; for the
 * rest it comes from what the settings do, and when nothing stands out it is a
 * part cut open with about as much infill as this one prints. `id` only picks
 * the color, so the same setup always looks the same.
 */
export function setupPicture({ setup, summary }: Printed, id: string): Picture {
  if (id in PARTS) return part(id as keyof typeof PARTS);
  const v = setup.process.values;
  if (v.spiral_mode === true) return part("vase");
  if (typeof v.fuzzy_skin === "string" && v.fuzzy_skin !== "none") return part("texture");
  if (typeof v.ironing_type === "string" && v.ironing_type !== "no ironing") return part("smoothTop");
  const infill = Number(summary.sparse_infill_density ?? 15);
  const amount = infill < 15 ? 10 : infill <= 30 ? 20 : 45;
  const color = pick(INSIDE, id);
  return { url: urlOf(`inside-${amount}-${color}`), tint: PLASTIC[color] };
}

/** The picture of a plugin of ours; the others are shown by their own icon. */
export function pluginPicture(id: string): Picture | null {
  const color = PLUGINS[id];
  return color ? { url: urlOf(`plugin-${id}`), tint: PLASTIC[color] } : null;
}
