/** Recently opened model files, kept on this computer for the home screen. */
export interface RecentFile {
  path: string;
  name: string;
  openedAt: number;
}

const KEY = "brixell.recent";
const MAX = 12;

export function loadRecent(): RecentFile[] {
  try {
    const raw = localStorage.getItem(KEY);
    const list = raw ? (JSON.parse(raw) as RecentFile[]) : [];
    return Array.isArray(list) ? list.filter((r) => typeof r.path === "string") : [];
  } catch {
    return [];
  }
}

export function fileName(path: string): string {
  return path.split(/[\\/]/).pop() ?? path;
}

/** Puts the files first, newest on top, without duplicates. */
export function rememberFiles(paths: string[], now = Date.now()): RecentFile[] {
  const fresh = paths.map((path) => ({ path, name: fileName(path), openedAt: now }));
  const list = [...fresh, ...loadRecent().filter((r) => !paths.includes(r.path))].slice(0, MAX);
  localStorage.setItem(KEY, JSON.stringify(list));
  return list;
}

export function forgetFile(path: string): RecentFile[] {
  const list = loadRecent().filter((r) => r.path !== path);
  localStorage.setItem(KEY, JSON.stringify(list));
  return list;
}
