use crate::cache::write_atomic;
use crate::provider::{CatalogError, CatalogSummary};
use brixell_core::settings::SettingValue;
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, HashSet};
use std::fs;
use std::path::PathBuf;
use std::time::{SystemTime, UNIX_EPOCH};

const SCHEMA_VERSION: u32 = 1;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum PrintOutcome {
    Success,
    Failed,
    Tweaked,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SavedThing {
    pub summary: CatalogSummary,
    pub local_thumbnail: Option<String>,
    pub pinned_files: Vec<String>,
    pub is_favorite: bool,
    pub in_print_queue: bool,
    pub updated_at_ms: u64,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Collection {
    pub id: String,
    pub name: String,
    pub thing_ids: Vec<u64>,
    pub created_at_ms: u64,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PrintJournalEntry {
    pub id: String,
    pub thing_id: u64,
    pub created_at_ms: u64,
    pub outcome: PrintOutcome,
    pub notes: String,
    pub printer_name: String,
    pub process_name: String,
    pub overrides: BTreeMap<String, SettingValue>,
    pub slots: Vec<JournalSlot>,
    pub print_seconds: Option<u64>,
    pub grams_total: Option<f64>,
    pub cost_total: Option<f64>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct JournalSlot {
    pub filament: String,
    pub color: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LocalVariant {
    pub id: String,
    pub origin_thing_id: u64,
    pub origin_file_id: Option<u64>,
    pub name: String,
    pub project_path: Option<String>,
    pub notes: String,
    pub scale: f32,
    pub rotation: [f32; 3],
    pub created_at_ms: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LibrarySnapshot {
    pub version: u32,
    pub saved_things: Vec<SavedThing>,
    pub collections: Vec<Collection>,
    pub journal: Vec<PrintJournalEntry>,
    pub variants: Vec<LocalVariant>,
}

impl Default for LibrarySnapshot {
    fn default() -> Self {
        Self {
            version: SCHEMA_VERSION,
            saved_things: Vec::new(),
            collections: Vec::new(),
            journal: Vec::new(),
            variants: Vec::new(),
        }
    }
}

#[derive(Debug, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct PersistedLibrary {
    version: u32,
    saved_things: BTreeMap<u64, SavedThing>,
    collections: Vec<Collection>,
    journal: Vec<PrintJournalEntry>,
    variants: Vec<LocalVariant>,
}

#[derive(Debug)]
pub struct LibraryStore {
    path: PathBuf,
    data: PersistedLibrary,
    seq: u64,
}

impl LibraryStore {
    pub fn load(path: PathBuf) -> Result<Self, CatalogError> {
        let data = if path.exists() {
            let bytes = fs::read(&path)?;
            match serde_json::from_slice::<PersistedLibrary>(&bytes) {
                Ok(data) => data,
                Err(_) => {
                    // The next save would write over favourites and print notes: keep them aside.
                    fs::copy(&path, path.with_extension(format!("broken-{}", now_ms())))?;
                    PersistedLibrary {
                        version: SCHEMA_VERSION,
                        ..Default::default()
                    }
                }
            }
        } else {
            PersistedLibrary {
                version: SCHEMA_VERSION,
                ..Default::default()
            }
        };
        Ok(Self { path, data, seq: 0 })
    }

    pub fn snapshot(&self) -> LibrarySnapshot {
        let mut saved_things: Vec<SavedThing> = self.data.saved_things.values().cloned().collect();
        saved_things.sort_by_key(|s| std::cmp::Reverse(s.updated_at_ms));
        let mut journal = self.data.journal.clone();
        journal.sort_by_key(|j| std::cmp::Reverse(j.created_at_ms));
        let mut variants = self.data.variants.clone();
        variants.sort_by_key(|v| std::cmp::Reverse(v.created_at_ms));
        LibrarySnapshot {
            version: SCHEMA_VERSION,
            saved_things,
            collections: self.data.collections.clone(),
            journal,
            variants,
        }
    }

    pub fn favorite_ids(&self) -> HashSet<u64> {
        self.data
            .saved_things
            .values()
            .filter(|s| s.is_favorite)
            .map(|s| s.summary.id)
            .collect()
    }

    pub fn pinned_thing_ids(&self) -> HashSet<u64> {
        let mut ids: HashSet<u64> = self
            .data
            .saved_things
            .values()
            .filter(|s| s.is_favorite || s.in_print_queue || !s.pinned_files.is_empty())
            .map(|s| s.summary.id)
            .collect();
        for c in &self.data.collections {
            ids.extend(c.thing_ids.iter().copied());
        }
        for j in &self.data.journal {
            ids.insert(j.thing_id);
        }
        for v in &self.data.variants {
            ids.insert(v.origin_thing_id);
        }
        ids
    }

    pub fn toggle_favorite(
        &mut self,
        summary: CatalogSummary,
        local_thumbnail: Option<String>,
    ) -> Result<bool, CatalogError> {
        let id = summary.id;
        let now = now_ms();
        let entry = self
            .data
            .saved_things
            .entry(id)
            .or_insert_with(|| SavedThing {
                summary: summary.clone(),
                local_thumbnail: local_thumbnail.clone(),
                pinned_files: Vec::new(),
                is_favorite: false,
                in_print_queue: false,
                updated_at_ms: now,
            });
        entry.summary = summary;
        if local_thumbnail.is_some() {
            entry.local_thumbnail = local_thumbnail;
        }
        entry.is_favorite = !entry.is_favorite;
        entry.summary.is_favorite = entry.is_favorite;
        entry.updated_at_ms = now;
        let active = entry.is_favorite;
        self.prune_if_unreferenced(id);
        self.save()?;
        Ok(active)
    }

    pub fn toggle_queue(
        &mut self,
        summary: CatalogSummary,
        local_thumbnail: Option<String>,
    ) -> Result<bool, CatalogError> {
        let id = summary.id;
        let now = now_ms();
        let entry = self
            .data
            .saved_things
            .entry(id)
            .or_insert_with(|| SavedThing {
                summary: summary.clone(),
                local_thumbnail: local_thumbnail.clone(),
                pinned_files: Vec::new(),
                is_favorite: false,
                in_print_queue: false,
                updated_at_ms: now,
            });
        entry.summary = summary;
        if local_thumbnail.is_some() {
            entry.local_thumbnail = local_thumbnail;
        }
        entry.in_print_queue = !entry.in_print_queue;
        entry.updated_at_ms = now;
        let active = entry.in_print_queue;
        self.prune_if_unreferenced(id);
        self.save()?;
        Ok(active)
    }

    pub fn pin_file(
        &mut self,
        summary: CatalogSummary,
        local_thumbnail: Option<String>,
        file_path: String,
    ) -> Result<(), CatalogError> {
        let now = now_ms();
        let entry = self
            .data
            .saved_things
            .entry(summary.id)
            .or_insert_with(|| SavedThing {
                summary: summary.clone(),
                local_thumbnail: local_thumbnail.clone(),
                pinned_files: Vec::new(),
                is_favorite: false,
                in_print_queue: false,
                updated_at_ms: now,
            });
        entry.summary = summary;
        entry.summary.is_cached_offline = true;
        if local_thumbnail.is_some() {
            entry.local_thumbnail = local_thumbnail;
        }
        if !entry.pinned_files.contains(&file_path) {
            entry.pinned_files.push(file_path);
        }
        entry.updated_at_ms = now;
        self.save()
    }

    pub fn create_collection(&mut self, name: &str) -> Result<Collection, CatalogError> {
        let clean = name.trim();
        if clean.is_empty() {
            return Err(CatalogError::Api("collection name cannot be empty".into()));
        }
        let col = Collection {
            id: self.next_id("col"),
            name: clean.to_owned(),
            thing_ids: Vec::new(),
            created_at_ms: now_ms(),
        };
        self.data.collections.push(col.clone());
        self.save()?;
        Ok(col)
    }

    pub fn delete_collection(&mut self, collection_id: &str) -> Result<(), CatalogError> {
        self.data.collections.retain(|c| c.id != collection_id);
        self.save()
    }

    pub fn set_collection_item(
        &mut self,
        collection_id: &str,
        summary: CatalogSummary,
        local_thumbnail: Option<String>,
        included: bool,
    ) -> Result<(), CatalogError> {
        let thing_id = summary.id;
        let col = self
            .data
            .collections
            .iter_mut()
            .find(|c| c.id == collection_id)
            .ok_or_else(|| CatalogError::Api("collection not found".into()))?;
        if included {
            if !col.thing_ids.contains(&thing_id) {
                col.thing_ids.push(thing_id);
            }
            let now = now_ms();
            self.data
                .saved_things
                .entry(thing_id)
                .or_insert_with(|| SavedThing {
                    summary,
                    local_thumbnail,
                    pinned_files: Vec::new(),
                    is_favorite: false,
                    in_print_queue: false,
                    updated_at_ms: now,
                });
        } else {
            col.thing_ids.retain(|&id| id != thing_id);
            self.prune_if_unreferenced(thing_id);
        }
        self.save()
    }

    pub fn add_journal_entry(
        &mut self,
        summary: CatalogSummary,
        local_thumbnail: Option<String>,
        mut entry: PrintJournalEntry,
    ) -> Result<PrintJournalEntry, CatalogError> {
        entry.id = self.next_id("jrn");
        entry.thing_id = summary.id;
        entry.created_at_ms = now_ms();
        self.data
            .saved_things
            .entry(summary.id)
            .or_insert_with(|| SavedThing {
                summary,
                local_thumbnail,
                pinned_files: Vec::new(),
                is_favorite: false,
                in_print_queue: false,
                updated_at_ms: entry.created_at_ms,
            });
        self.data.journal.push(entry.clone());
        self.save()?;
        Ok(entry)
    }

    pub fn delete_journal_entry(&mut self, entry_id: &str) -> Result<(), CatalogError> {
        let removed_thing = self
            .data
            .journal
            .iter()
            .find(|e| e.id == entry_id)
            .map(|e| e.thing_id);
        self.data.journal.retain(|e| e.id != entry_id);
        if let Some(tid) = removed_thing {
            self.prune_if_unreferenced(tid);
        }
        self.save()
    }

    pub fn save_variant(
        &mut self,
        summary: CatalogSummary,
        local_thumbnail: Option<String>,
        mut variant: LocalVariant,
    ) -> Result<LocalVariant, CatalogError> {
        variant.id = self.next_id("var");
        variant.origin_thing_id = summary.id;
        variant.created_at_ms = now_ms();
        self.data
            .saved_things
            .entry(summary.id)
            .or_insert_with(|| SavedThing {
                summary,
                local_thumbnail,
                pinned_files: Vec::new(),
                is_favorite: false,
                in_print_queue: false,
                updated_at_ms: variant.created_at_ms,
            });
        self.data.variants.push(variant.clone());
        self.save()?;
        Ok(variant)
    }

    pub fn delete_variant(&mut self, variant_id: &str) -> Result<(), CatalogError> {
        let removed_thing = self
            .data
            .variants
            .iter()
            .find(|v| v.id == variant_id)
            .map(|v| v.origin_thing_id);
        self.data.variants.retain(|v| v.id != variant_id);
        if let Some(tid) = removed_thing {
            self.prune_if_unreferenced(tid);
        }
        self.save()
    }

    pub fn search_local(&self, term: &str) -> Vec<SavedThing> {
        let words: Vec<String> = term
            .to_ascii_lowercase()
            .split_whitespace()
            .map(str::to_owned)
            .collect();
        let mut results: Vec<SavedThing> = self
            .data
            .saved_things
            .values()
            .filter(|saved| {
                if words.is_empty() {
                    return true;
                }
                let id = saved.summary.id;
                let mut hay = format!(
                    "{} {} {}",
                    saved.summary.title.to_ascii_lowercase(),
                    saved.summary.creator.to_ascii_lowercase(),
                    id
                );
                for col in &self.data.collections {
                    if col.thing_ids.contains(&id) {
                        hay.push(' ');
                        hay.push_str(&col.name.to_ascii_lowercase());
                    }
                }
                for j in &self.data.journal {
                    if j.thing_id == id {
                        hay.push(' ');
                        hay.push_str(&j.notes.to_ascii_lowercase());
                    }
                }
                for v in &self.data.variants {
                    if v.origin_thing_id == id {
                        hay.push(' ');
                        hay.push_str(&v.name.to_ascii_lowercase());
                        hay.push(' ');
                        hay.push_str(&v.notes.to_ascii_lowercase());
                    }
                }
                words.iter().all(|w| hay.contains(w))
            })
            .cloned()
            .collect();
        results.sort_by_key(|s| std::cmp::Reverse(s.updated_at_ms));
        results
    }

    fn prune_if_unreferenced(&mut self, thing_id: u64) {
        let Some(entry) = self.data.saved_things.get(&thing_id) else {
            return;
        };
        let referenced = entry.is_favorite
            || entry.in_print_queue
            || !entry.pinned_files.is_empty()
            || self
                .data
                .collections
                .iter()
                .any(|c| c.thing_ids.contains(&thing_id))
            || self.data.journal.iter().any(|j| j.thing_id == thing_id)
            || self
                .data
                .variants
                .iter()
                .any(|v| v.origin_thing_id == thing_id);
        if !referenced {
            self.data.saved_things.remove(&thing_id);
        }
    }

    fn next_id(&mut self, prefix: &str) -> String {
        self.seq = self.seq.saturating_add(1);
        format!("{prefix}-{}-{}", now_ms(), self.seq)
    }

    fn save(&self) -> Result<(), CatalogError> {
        let bytes = serde_json::to_vec_pretty(&self.data)
            .map_err(|e| CatalogError::Api(format!("library serialize failed: {e}")))?;
        write_atomic(&self.path, &bytes)
    }
}

fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::provider::LicenseInfo;

    #[test]
    fn an_unreadable_library_is_kept_aside() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("library.v1.json");
        fs::write(&path, b"{ not json").unwrap();
        let mut store = LibraryStore::load(path).unwrap();
        store.create_collection("Vasos").unwrap();
        let kept = fs::read_dir(dir.path())
            .unwrap()
            .flatten()
            .filter(|e| e.file_name().to_string_lossy().contains("broken"))
            .any(|e| fs::read(e.path()).unwrap() == b"{ not json");
        assert!(kept);
    }

    fn sample_summary(id: u64, title: &str) -> CatalogSummary {
        CatalogSummary {
            provider: "thingiverse".into(),
            id,
            title: title.into(),
            creator: "gustavo".into(),
            thumbnail_url: String::new(),
            like_count: 12,
            make_count: 3,
            file_count: 1,
            license: LicenseInfo::from_raw("cc-by"),
            tags: Vec::new(),
            is_cached_offline: false,
            is_favorite: false,
        }
    }

    #[test]
    fn crud_persists_favorites_collections_journal_and_variants() {
        let dir = tempfile::tempdir().unwrap();
        let db_path = dir.path().join("library.v1.json");
        let mut store = LibraryStore::load(db_path.clone()).unwrap();

        let s = sample_summary(42, "Suporte Câmera Kobra");
        assert!(store.toggle_favorite(s.clone(), None).unwrap());
        assert!(store.toggle_queue(s.clone(), None).unwrap());

        let col = store.create_collection("Oficina").unwrap();
        store
            .set_collection_item(&col.id, s.clone(), None, true)
            .unwrap();

        let mut overrides = BTreeMap::new();
        overrides.insert("layer_height".into(), SettingValue::Number(0.16));
        let j = store
            .add_journal_entry(
                s.clone(),
                None,
                PrintJournalEntry {
                    id: String::new(),
                    thing_id: 42,
                    created_at_ms: 0,
                    outcome: PrintOutcome::Success,
                    notes: "Ficou perfeito em PETG".into(),
                    printer_name: "Anycubic Kobra 4 0.4 nozzle".into(),
                    process_name: "0.20mm Standard".into(),
                    overrides,
                    slots: vec![JournalSlot {
                        filament: "Anycubic PETG".into(),
                        color: "#1c7ed6".into(),
                    }],
                    print_seconds: Some(3600),
                    grams_total: Some(45.2),
                    cost_total: Some(6.8),
                },
            )
            .unwrap();

        let v = store
            .save_variant(
                s.clone(),
                None,
                LocalVariant {
                    id: String::new(),
                    origin_thing_id: 42,
                    origin_file_id: Some(7),
                    name: "Escala 115%".into(),
                    project_path: Some("/tmp/suporte-115.3mf".into()),
                    notes: "Cabendo celular com capa".into(),
                    scale: 1.15,
                    rotation: [0.0, 0.0, 90.0],
                    created_at_ms: 0,
                },
            )
            .unwrap();

        // Reload from disk and verify everything survived.
        let reloaded = LibraryStore::load(db_path).unwrap();
        let snap = reloaded.snapshot();
        assert_eq!(snap.saved_things.len(), 1);
        assert!(snap.saved_things[0].is_favorite);
        assert!(snap.saved_things[0].in_print_queue);
        assert_eq!(snap.collections.len(), 1);
        assert_eq!(snap.journal.len(), 1);
        assert_eq!(snap.journal[0].id, j.id);
        assert_eq!(snap.variants.len(), 1);
        assert_eq!(snap.variants[0].id, v.id);

        assert_eq!(reloaded.search_local("oficina").len(), 1);
        assert_eq!(reloaded.search_local("petg").len(), 1);
        assert_eq!(reloaded.search_local("115%").len(), 1);
        assert!(reloaded.search_local("inexistente").is_empty());
    }
}
