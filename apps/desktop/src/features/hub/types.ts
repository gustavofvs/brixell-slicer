import type { CostBreakdown, MeshReport, SettingValue } from "../slicer/types";

export interface LicenseInfo {
  raw: string;
  commercialAllowed: boolean;
  attributionRequired: boolean;
}

export interface CatalogSummary {
  provider: string;
  id: number;
  title: string;
  creator: string;
  thumbnailUrl: string;
  likeCount: number;
  makeCount: number;
  fileCount: number;
  license: LicenseInfo;
  tags: string[];
  isCachedOffline: boolean;
  isFavorite: boolean;
}

export interface DetailPart {
  kind: string;
  name: string;
  data: string;
}

export interface CatalogFile {
  id: number;
  name: string;
  sizeBytes: number;
  format: string;
  downloadUrl: string;
  thumbnailUrl: string | null;
  cachedPath: string | null;
}

export interface CatalogDetail {
  summary: CatalogSummary;
  description: string;
  instructions: string;
  tags: string[];
  detailsParts: DetailPart[];
  previewImage: string;
  publicUrl: string;
  files: CatalogFile[];
  galleryImages?: string[];
  downloadCount?: number;
  viewCount?: number;
  collectCount?: number;
  addedAt?: string;
  creatorAvatar?: string | null;
}

export interface SuggestedSetting {
  settingId: string;
  value: SettingValue;
  confidence: "medium" | "high";
  sourceSnippet: string;
}

export interface ParsedRecommendations {
  settings: SuggestedSetting[];
  suggestedMaterial: string | null;
  supportFreeHint: boolean;
}

export interface CatalogDetailResponse {
  detail: CatalogDetail;
  recommendations: ParsedRecommendations;
}

export type PartCountFilter = "any" | "single" | "multi";
export type SortOrder = "relevant" | "popular" | "makes" | "newest";

export interface SearchFilters {
  hasMakes: boolean;
  minMakes?: number | null;
  commercialOnly: boolean;
  personalOnly: boolean;
  partCount: PartCountFilter;
  noSupportsOnly: boolean;
  sort: SortOrder;
}

export interface SearchQuery {
  term: string;
  page: number;
  perPage: number;
  filters: SearchFilters;
}

export interface SearchPage {
  items: CatalogSummary[];
  total: number;
  page: number;
  perPage: number;
  hasMore: boolean;
  fromCache: boolean;
}

export interface TokenStatus {
  configured: boolean;
  source: "builtin" | "env" | "none";
}

export interface CacheStats {
  metaBytes: number;
  thumbBytes: number;
  fileBytes: number;
  cachedModelCount: number;
  maxThumbBytes: number;
}

export type DownloadStatus = "queued" | "downloading" | "completed" | "cancelled" | "failed";

export interface DownloadProgress {
  taskId: string;
  thingId: number;
  fileId: number;
  fileName: string;
  downloadedBytes: number;
  totalBytes: number | null;
  status: DownloadStatus;
  cachedPath: string | null;
  errorCode: string | null;
  errorDetail: string | null;
}

export type PrintOutcome = "success" | "failed" | "tweaked";

export interface SavedThing {
  summary: CatalogSummary;
  localThumbnail: string | null;
  pinnedFiles: string[];
  isFavorite: boolean;
  inPrintQueue: boolean;
  updatedAtMs: number;
}

export interface Collection {
  id: string;
  name: string;
  thingIds: number[];
  createdAtMs: number;
}

export interface JournalSlot {
  filament: string;
  color: string;
}

export interface PrintJournalEntry {
  id: string;
  thingId: number;
  createdAtMs: number;
  outcome: PrintOutcome;
  notes: string;
  printerName: string;
  processName: string;
  overrides: Record<string, SettingValue>;
  slots: JournalSlot[];
  printSeconds: number | null;
  gramsTotal: number | null;
  costTotal: number | null;
}

export interface LocalVariant {
  id: string;
  originThingId: number;
  originFileId: number | null;
  name: string;
  projectPath: string | null;
  notes: string;
  scale: number;
  rotation: [number, number, number];
  createdAtMs: number;
}

export interface LibrarySnapshot {
  version: number;
  savedThings: SavedThing[];
  collections: Collection[];
  journal: PrintJournalEntry[];
  variants: LocalVariant[];
}

export type Severity = "ok" | "warning" | "critical";

export interface PrintabilityReport {
  mesh: MeshReport;
  overhangAreaMm2: number;
  overhangPercent: number;
  overhangLevel: Severity;
  thinWallCount: number;
  minWallMm: number | null;
  thinWallLevel: Severity;
  suggestedRotationDeg: [number, number, number];
  overhangReductionPercent: number;
  needsRepair: boolean;
}

export interface CatalogEstimate {
  mode: "sliced" | "fast";
  printSeconds: number;
  gramsTotal: number;
  layerCount: number;
  cost: CostBreakdown;
}
