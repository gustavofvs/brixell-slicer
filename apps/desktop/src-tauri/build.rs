use std::path::Path;

fn read_dotenv_token(path: &Path) -> Option<String> {
    let raw = std::fs::read_to_string(path).ok()?;
    for line in raw.lines() {
        let trimmed = line.trim();
        if trimmed.is_empty() || trimmed.starts_with('#') {
            continue;
        }
        if let Some(rest) = trimmed.strip_prefix("THINGIVERSE_APP_TOKEN=") {
            let val = rest.trim().trim_matches('"').trim_matches('\'').trim();
            if !val.is_empty() {
                return Some(val.to_owned());
            }
        }
    }
    None
}

fn main() {
    println!("cargo:rerun-if-env-changed=THINGIVERSE_APP_TOKEN");
    let dotenv = Path::new("../../../.env");
    if dotenv.exists() {
        println!("cargo:rerun-if-changed={}", dotenv.display());
    }

    let token = std::env::var("THINGIVERSE_APP_TOKEN")
        .ok()
        .map(|s| s.trim().to_owned())
        .filter(|s| !s.is_empty())
        .or_else(|| read_dotenv_token(dotenv));

    if let Some(val) = token {
        println!("cargo:rustc-env=BRIXELL_THINGIVERSE_APP_TOKEN={val}");
    }

    tauri_build::build();
}
