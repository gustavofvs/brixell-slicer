import type { SupabaseClient } from "@supabase/supabase-js";

/**
 * The Brixell account server, the same the app uses (crates/account/src/lib.rs). The key is meant to be
 * public: what each person may read or change is decided by the database, row by row.
 */
const URL = "https://kaejkonnbnhciplaakxq.supabase.co";
const KEY = "sb_publishable_BlyRg11PUoOpgJWiyJPs9w_6E6Cs-7P";

let client: Promise<SupabaseClient> | null = null;
/** Loaded only by the pages that need it. */
export function server(): Promise<SupabaseClient> {
  client ??= import("@supabase/supabase-js").then(({ createClient }) =>
    createClient(URL, KEY, { auth: { flowType: "pkce", storageKey: "brixell.account", detectSessionInUrl: true } }),
  );
  return client;
}

export interface Setup {
  id: string;
  author: string;
  name: string;
  description: string;
  printer: string;
  material: string | null;
  values: Record<string, string | number | boolean>;
  likes: number;
  hidden: boolean;
  liked: boolean;
  mine: boolean;
  createdAt: string;
}

const text = (v: unknown, max: number) => (typeof v === "string" ? v.slice(0, max) : "");
const record = (v: unknown): Record<string, unknown> => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {});

/** One row of the gallery. Its file was written by a stranger, so nothing in it is taken for granted. */
export function readSetup(row: unknown): Setup | null {
  const r = record(row);
  const s = record(r.setup);
  const id = text(r.id, 40);
  const name = text(s.name, 120);
  if (!id || !name) return null;
  const values: Setup["values"] = {};
  for (const [k, v] of Object.entries(record(record(s.process).values))) if (["string", "number", "boolean"].includes(typeof v)) values[k.slice(0, 60)] = typeof v === "string" ? v.slice(0, 80) : (v as number | boolean);
  const filament = text(record(s.filament).base, 120);
  return {
    id,
    author: text(r.author, 40),
    name,
    description: text(s.description, 600),
    printer: text(s.printer, 120),
    material: filament ? filament.replace(/\s*@.*$/, "") : null,
    values,
    likes: Number(r.likes) || 0,
    hidden: r.hidden === true,
    liked: r.liked === true,
    mine: r.mine === true,
    createdAt: text(r.created_at, 40),
  };
}

export async function findSetups(query: { text?: string; sort?: "top" | "new"; mine?: boolean }): Promise<Setup[]> {
  const { data, error } = await (await server()).rpc("search_settings", { p_printer: null, p_query: query.text ?? "", p_sort: query.sort ?? "top", p_mine: query.mine ?? false, p_limit: 60, p_offset: 0 });
  if (error) throw error;
  return ((data as unknown[]) ?? []).map(readSetup).filter((s) => s !== null);
}

/** The rule of the database for public names, to say what is wrong before asking it. */
export const goodName = (name: string) => /^[a-z0-9](-?[a-z0-9])+$/.test(name) && name.length >= 3 && name.length <= 24;

/** What the server refused, in one of the words the pages explain. */
export function reason(error: unknown): "taken" | "invalid" | "signedOut" | "offline" | "other" {
  const e = record(error);
  if (e.code === "23505") return "taken";
  if (["23514", "23502", "22P02"].includes(String(e.code))) return "invalid";
  if (e.code === "42501" || e.status === 401 || e.code === "PGRST301") return "signedOut";
  return /fetch|network|load failed/i.test(String(e.message)) ? "offline" : "other";
}
