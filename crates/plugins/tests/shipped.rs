//! The plugins that come with the app and the examples in the docs.

use brixell_plugins::package::Package;
use std::path::{Path, PathBuf};

fn folders(inside: &str) -> Vec<PathBuf> {
    let root = Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("../..")
        .join(inside);
    let mut all: Vec<PathBuf> = std::fs::read_dir(root)
        .unwrap()
        .map(|e| e.unwrap().path())
        .filter(|p| p.is_dir())
        .collect();
    all.sort();
    assert!(!all.is_empty());
    all
}

#[test]
fn every_one_is_a_good_package_in_a_folder_with_its_id() {
    for inside in ["resources/plugins", "docs/plugins/examples"] {
        for folder in folders(inside) {
            let p =
                Package::load(&folder).unwrap_or_else(|e| panic!("{}: {e:?}", folder.display()));
            assert_eq!(folder.file_name().unwrap(), p.manifest.id.as_str());
        }
    }
}

/// They are on from the start, so nobody is asked: they must not reach out.
#[test]
fn the_official_ones_stay_inside_the_app() {
    for folder in folders("resources/plugins") {
        let m = Package::load(&folder).unwrap().manifest;
        assert!(m.connections.is_empty(), "{}", m.id);
        assert!(m.icon.is_some(), "{}", m.id);
    }
}
