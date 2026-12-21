import type { CatalogDetail } from "../types";

export interface PrintSettingEntry {
  key: string;
  label: string;
  value: string;
  tone?: "good" | "warn" | "neutral";
}

export interface ParsedPrintSettings {
  specs: PrintSettingEntry[];
  notes: string | null;
}

export interface ParsedDetailSection {
  title: string;
  body: string;
  videos: string[];
}

export interface ParsedDetailContent {
  description: string;
  instructions: string | null;
  printSettings: ParsedPrintSettings | null;
  sections: ParsedDetailSection[];
}

const PRINT_SETTING_LABELS: { key: string; aliases: string[]; label: string }[] = [
  { key: "printer", aliases: ["printer"], label: "Impressora" },
  { key: "printer_brand", aliases: ["printer brand", "printer_brand", "brand"], label: "Marca" },
  { key: "resolution", aliases: ["resolution", "layer height", "layer_height"], label: "Resolução" },
  { key: "infill", aliases: ["infill"], label: "Preenchimento" },
  { key: "supports", aliases: ["supports", "support"], label: "Suportes" },
  { key: "rafts", aliases: ["rafts", "raft"], label: "Raft" },
  { key: "filament_material", aliases: ["filament_material", "filament material", "material"], label: "Material" },
  { key: "filament_brand", aliases: ["filament_brand", "filament brand"], label: "Marca do filamento" },
  { key: "filament_color", aliases: ["filament_color", "filament color", "color"], label: "Cor" },
];

const KNOWN_PRINT_KEYS = new Set([
  ...PRINT_SETTING_LABELS.flatMap((entry) => entry.aliases),
  "notes",
]);

const SECTION_TITLE_MAP: Record<string, string> = {
  "post-printing": "Pós-processamento",
  "post printing": "Pós-processamento",
  "how i designed this": "Como foi projetado",
  "custom section": "Detalhes adicionais",
  summary: "Resumo",
  "print settings": "Configurações do autor",
};

/**
 * Parses JSON strings safely, tolerating Thingiverse's broken payloads where
 * literal newlines/tabs appear unescaped inside quoted JSON string values.
 */
export function tryParseLooseJson(raw: string): unknown | null {
  const trimmed = raw.trim();
  if (!trimmed.startsWith("[") && !trimmed.startsWith("{")) return null;

  try {
    return JSON.parse(trimmed);
  } catch {
    const escaped = escapeControlCharsInStrings(trimmed);
    try {
      return JSON.parse(escaped);
    } catch {
      return null;
    }
  }
}

function escapeControlCharsInStrings(input: string): string {
  let out = "";
  let inString = false;
  let escaped = false;

  for (let i = 0; i < input.length; i++) {
    const ch = input[i];
    if (inString) {
      if (escaped) {
        out += ch;
        escaped = false;
      } else if (ch === "\\") {
        out += ch;
        escaped = true;
      } else if (ch === '"') {
        out += ch;
        inString = false;
      } else if (ch === "\n") {
        out += "\\n";
      } else if (ch === "\r") {
        out += "\\r";
      } else if (ch === "\t") {
        out += "\\t";
      } else {
        out += ch;
      }
    } else {
      if (ch === '"') inString = true;
      out += ch;
    }
  }

  return out;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function stripHtml(raw: string): string {
  if (!raw.includes("<") && !raw.includes("&")) return raw;
  return raw
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/(?:p|div|li|tr|h[1-6])>/gi, "\n")
    .replace(/<[^>]+>/g, "")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&micro;/gi, "µ")
    .replace(/&#x([0-9a-f]+);/gi, (_m, hex: string) => String.fromCodePoint(parseInt(hex, 16)))
    .replace(/&#([0-9]+);/g, (_m, dec: string) => String.fromCodePoint(parseInt(dec, 10)))
    .replace(/\n{3,}/g, "\n\n");
}

function cleanString(value: unknown): string {
  if (typeof value !== "string") {
    if (typeof value === "number" || typeof value === "boolean") return String(value);
    return "";
  }

  let text = value.replace(/\r\n/g, "\n").trim();
  if (!text) return "";

  const lower = text.toLowerCase();
  if (lower === "null" || lower === "undefined" || text === "[]" || text === "{}") {
    return "";
  }

  // Strip stray Thingiverse JSON wrapper fragments when a cached summary leaked partial markers.
  if (text.startsWith('[{"content":"')) {
    text = text.slice('[{"content":"'.length);
  }
  if (text.endsWith('"}]')) {
    text = text.slice(0, -3);
  }

  text = stripHtml(text).trim();
  const afterLower = text.toLowerCase();
  if (!text || afterLower === "null" || afterLower === "undefined") return "";
  return text;
}

function normalizeTextKey(text: string): string {
  return text.toLowerCase().replace(/\s+/g, " ").trim();
}

function translateSectionTitle(rawName: string): string {
  const trimmed = rawName.trim();
  if (!trimmed) return "";
  return SECTION_TITLE_MAP[trimmed.toLowerCase()] ?? trimmed;
}

function normalizeToggleValue(key: string, raw: string): { value: string; tone: "good" | "warn" | "neutral" } {
  const trimmed = raw.trim();
  if (key !== "supports" && key !== "rafts") {
    return { value: trimmed, tone: "neutral" };
  }
  const lower = trimmed.toLowerCase();
  if (lower === "no" || lower === "false" || lower === "none" || lower === "não") {
    return { value: "Não", tone: key === "supports" ? "good" : "neutral" };
  }
  if (lower === "yes" || lower === "true" || lower === "sim") {
    return { value: "Sim", tone: key === "supports" ? "warn" : "neutral" };
  }
  if (lower === "doesn't matter" || lower === "doesnt matter" || lower === "any") {
    return { value: "Indiferente", tone: "neutral" };
  }
  return { value: trimmed, tone: "neutral" };
}

function formatFallbackLabel(rawKey: string): string {
  const cleaned = rawKey.replace(/[_-]+/g, " ").trim();
  if (!cleaned) return rawKey;
  return cleaned.charAt(0).toUpperCase() + cleaned.slice(1);
}

function isVideoUrl(raw: string): boolean {
  return /^https?:\/\/\S+/i.test(raw.trim());
}

function extractRecords(parsed: unknown): Record<string, unknown>[] {
  if (isPlainObject(parsed)) return [parsed];
  if (Array.isArray(parsed)) return parsed.filter(isPlainObject);
  return [];
}

function isPrintSettingsPart(name: string, records: Record<string, unknown>[]): boolean {
  if (/print\s*settings/i.test(name)) return true;
  if (records.length === 0) return false;
  let hits = 0;
  for (const record of records) {
    for (const key of Object.keys(record)) {
      if (KNOWN_PRINT_KEYS.has(key.toLowerCase().trim())) hits++;
    }
  }
  return hits >= 2;
}

function parsePrintSettingsRecords(records: Record<string, unknown>[]): ParsedPrintSettings | null {
  const merged = new Map<string, string>();
  const extraOrder: string[] = [];

  for (const record of records) {
    for (const [rawKey, rawValue] of Object.entries(record)) {
      const normalizedKey = rawKey.toLowerCase().trim();
      if (!normalizedKey || normalizedKey === "video" || normalizedKey === "content" || normalizedKey === "title") {
        continue;
      }
      const cleaned = cleanString(rawValue);
      if (!cleaned) continue;
      if (!merged.has(normalizedKey)) extraOrder.push(normalizedKey);
      merged.set(normalizedKey, cleaned);
    }
  }

  const specs: PrintSettingEntry[] = [];
  const consumed = new Set<string>(["notes"]);

  for (const def of PRINT_SETTING_LABELS) {
    const matchedAlias = def.aliases.find((alias) => merged.has(alias));
    if (!matchedAlias) continue;
    const rawValue = merged.get(matchedAlias);
    if (!rawValue) continue;
    for (const alias of def.aliases) consumed.add(alias);
    const { value, tone } = normalizeToggleValue(def.key, rawValue);
    specs.push({ key: def.key, label: def.label, value, tone });
  }

  for (const key of extraOrder) {
    if (consumed.has(key)) continue;
    const rawValue = merged.get(key);
    if (!rawValue) continue;
    specs.push({ key, label: formatFallbackLabel(key), value: rawValue, tone: "neutral" });
  }

  const notes = merged.get("notes") ?? null;
  if (specs.length === 0 && !notes) return null;
  return { specs, notes };
}

function unwrapTextField(raw: string): string {
  const parsed = tryParseLooseJson(raw);
  if (parsed !== null) {
    const records = extractRecords(parsed);
    const contents = records.map((r) => cleanString(r.content ?? r.summary ?? r.description)).filter(Boolean);
    if (contents.length > 0) return contents.join("\n\n");
    return "";
  }
  return cleanString(raw);
}

function mergePrintSettings(
  current: ParsedPrintSettings | null,
  incoming: ParsedPrintSettings,
): ParsedPrintSettings {
  if (!current) return incoming;
  const seen = new Set(current.specs.map((s) => s.key));
  const specs = [...current.specs];
  for (const entry of incoming.specs) {
    if (!seen.has(entry.key)) {
      specs.push(entry);
      seen.add(entry.key);
    }
  }
  const notes = [current.notes, incoming.notes].filter(Boolean).join("\n\n") || null;
  return { specs, notes };
}

export function parseDetailContent(
  detail: Pick<CatalogDetail, "description" | "instructions" | "detailsParts">,
): ParsedDetailContent {
  let description = unwrapTextField(detail.description);
  const rawInstructions = unwrapTextField(detail.instructions);
  const instructions =
    rawInstructions && normalizeTextKey(rawInstructions) !== normalizeTextKey(description)
      ? rawInstructions
      : null;

  let printSettings: ParsedPrintSettings | null = null;
  const sections: ParsedDetailSection[] = [];

  for (const part of detail.detailsParts ?? []) {
    const raw = part.data.trim();
    if (!raw) continue;
    const lowerRaw = raw.toLowerCase();
    if (lowerRaw === "null" || lowerRaw === "undefined" || raw === "[]" || raw === "{}") {
      continue;
    }

    const parsed = tryParseLooseJson(raw);
    const records = parsed !== null ? extractRecords(parsed) : [];

    // 1. Structured Print Settings
    if (records.length > 0 && isPrintSettingsPart(part.name, records)) {
      const parsedSettings = parsePrintSettingsRecords(records);
      if (parsedSettings) {
        printSettings = mergePrintSettings(printSettings, parsedSettings);
      }
      continue;
    }

    // 2. Summary deduplication / fallback description
    if (/^summary$/i.test(part.name.trim())) {
      const text =
        records.length > 0
          ? records.map((r) => cleanString(r.content ?? r.summary)).filter(Boolean).join("\n\n")
          : cleanString(raw);
      if (!text) continue;
      if (!description) {
        description = text;
      } else if (normalizeTextKey(text) !== normalizeTextKey(description)) {
        sections.push({ title: translateSectionTitle(part.name), body: text, videos: [] });
      }
      continue;
    }

    // 3. Structured Custom / Story sections (e.g. [{ title, content }, { video: "" }])
    if (parsed !== null) {
      if (records.length === 0) continue;
      const videos: string[] = [];
      const entries: { title: string; body: string }[] = [];

      for (const record of records) {
        const videoUrl = cleanString(record.video);
        if (videoUrl && isVideoUrl(videoUrl) && !videos.includes(videoUrl)) {
          videos.push(videoUrl);
        }
        const body = cleanString(record.content ?? record.body ?? record.text ?? record.description);
        const title = cleanString(record.title);
        if (body) {
          entries.push({
            title: title || translateSectionTitle(part.name),
            body,
          });
        }
      }

      if (entries.length === 0 && videos.length === 0) continue;

      if (entries.length > 0) {
        entries.forEach((entry, idx) => {
          sections.push({
            title: entry.title,
            body: entry.body,
            videos: idx === entries.length - 1 ? videos : [],
          });
        });
      } else {
        sections.push({
          title: videos.length === 1 ? "Vídeo" : "Vídeos",
          body: "",
          videos,
        });
      }
      continue;
    }

    // 4. Plain markdown / text detail part
    const body = cleanString(raw);
    if (!body) continue;
    sections.push({
      title: translateSectionTitle(part.name),
      body,
      videos: [],
    });
  }

  return {
    description,
    instructions,
    printSettings,
    sections,
  };
}
