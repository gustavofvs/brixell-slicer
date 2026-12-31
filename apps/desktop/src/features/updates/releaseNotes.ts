/**
 * What the update window tells about a release, taken from its notes.
 *
 * The notes (docs/releases/v<version>.md) open with a sentence and a few highlights, then a
 * `<!-- more -->` marker; the long sections after it stay on the site. The release workflow
 * adds the same opening in other languages inside comments, `<!-- app:pt-BR … -->`, which
 * GitHub does not show.
 */
export type ReleaseKind = "version" | "features" | "fixes";

export interface Highlight {
  title: string;
  text: string;
}

const MORE = "<!-- more -->";
/** More than this and people stop reading. The rest is one click away. */
const MOST = 3;

/** Why the update exists: a new generation (0.5 → 0.6), new features, or only corrections. */
export function releaseKind(version: string, current: string, body: string | undefined | null): ReleaseKind {
  const generation = (v: string) => v.replace(/^v/, "").split(".").slice(0, 2).join(".");
  if (generation(version) !== generation(current)) return "version";
  const sections = [...(body ?? "").matchAll(/^## +(.+?)\s*$/gm)].map((m) => m[1]!.toLowerCase());
  return sections.includes("fixes") && !sections.some((s) => s === "new" || s === "what's new") ? "fixes" : "features";
}

/** The opening of the notes in the language of the app, or in English when nobody translated it. */
function opening(body: string, locale: string): string {
  const mark = `<!-- app:${locale}\n`;
  const from = body.indexOf(mark);
  if (from >= 0) return body.slice(from + mark.length).split("-->")[0]!;
  return body.split(MORE)[0]!.replace(/<!--[\s\S]*?-->/g, "");
}

const plain = (markdown: string) =>
  markdown
    .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
    .replace(/\*\*|__|`/g, "")
    .replace(/\s+/g, " ")
    .trim();

/** The few things worth knowing before installing. Without a list, the first paragraph stands in for it. */
export function releaseHighlights(notes: string | undefined | null, locale: string): Highlight[] {
  if (!notes) return [];
  const text = opening(notes.replace(/\r\n/g, "\n"), locale).trim();
  const items = [...text.matchAll(/^[-*] +(.+(?:\n {2,}\S.*)*)/gm)].map((m) => m[1]!);
  if (items.length === 0) {
    const first = plain(text.split(/\n{2,}/)[0]!.replace(/^#{1,6} +/gm, ""));
    return first ? [{ title: "", text: first }] : [];
  }
  return items.slice(0, MOST).map((item) => {
    // "**Name.** What it does" or "**Name**: what it does"; a line without a name is all title.
    const named = /^\*\*(.+?)\*\*[:.]?\s*([\s\S]*)$/.exec(item);
    return { title: plain(named ? named[1]! : item).replace(/[.:]$/, ""), text: plain(named?.[2] ?? "") };
  });
}
