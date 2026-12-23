export interface Entry {
  slug: string;
  title: string;
  description: string;
  text: string;
}

/** Without accents, so "calibracao" finds "calibração"; the length stays the same. */
export const flat = (s: string) => s.replace(/[À-ÿ]/g, (c) => c.normalize("NFD")[0]!).toLowerCase();

/** Pages with every word, the ones with the words in the title first, and the text around the first match. */
export function findDocs(entries: Entry[], query: string, limit = 8): (Entry & { around: string })[] {
  const words = flat(query).split(/\s+/).filter(Boolean);
  return entries
    .map((e) => {
      const title = flat(e.title);
      const about = flat(e.description);
      const text = flat(e.text);
      let score = 0;
      for (const w of words) {
        const hit = (title.includes(w) ? 10 : 0) + (about.includes(w) ? 4 : 0) + Math.min(3, text.split(w).length - 1);
        if (hit === 0) return null;
        score += hit;
      }
      const at = text.indexOf(words[0]!);
      const start = Math.max(0, e.text.lastIndexOf(" ", Math.max(0, at - 40)) + 1);
      const around = at < 0 ? e.description : `${start ? "… " : ""}${e.text.slice(start, start + 110).trim()}…`;
      return { ...e, around, score };
    })
    .filter((e) => e !== null)
    .sort((a, b) => b.score - a.score)
    .slice(0, limit);
}
