/** The filament the visitor picked: it colours the site and what Brix prints with. */
export const SPOOLS = [
  { id: "yellow", pt: "Amarelo", en: "Yellow", ground: "#ffcb2e", thread: "#f4511e" },
  { id: "mint", pt: "Menta", en: "Mint", ground: "#5fe0cb", thread: "#0b45d3" },
  { id: "coral", pt: "Coral", en: "Coral", ground: "#ff8a6b", thread: "#ffd43b" },
  { id: "sky", pt: "Céu", en: "Sky", ground: "#8fc1ff", thread: "#ff6a3d" },
] as const;
export type SpoolId = (typeof SPOOLS)[number]["id"];

const KEY = "brixell.spool";
const find = (id: string | undefined) => SPOOLS.find((s) => s.id === id) ?? SPOOLS[0];
export const currentSpool = () => find(document.documentElement.dataset.spool);
export const threadColor = () => currentSpool().thread;

export function pickSpool(id: SpoolId): void {
  document.documentElement.dataset.spool = id;
  try {
    localStorage.setItem(KEY, id);
  } catch {
    // Private windows may refuse; the colour just lasts for this page.
  }
  dispatchEvent(new CustomEvent("spool", { detail: find(id).thread }));
}

export function onThread(listen: (color: string) => void): () => void {
  const on = (e: Event) => listen((e as CustomEvent<string>).detail);
  addEventListener("spool", on);
  return () => removeEventListener("spool", on);
}

/** Runs before the page paints, so the chosen colour never flashes. */
export const SPOOL_SCRIPT = `try{var s=localStorage.getItem("${KEY}");if(s)document.documentElement.dataset.spool=s}catch(e){}`;
