//! Old Thingiverse records hold text that was read with the wrong encoding
//! before it was saved ("NÂ° 7" for "N° 7"). This puts it back.

use serde_json::Value;

/// Repairs every text of an answer. Addresses stay as they came: they have to
/// match what the server knows.
pub fn repair(value: &mut Value) {
    match value {
        Value::String(s) if !s.starts_with("http") => {
            if let Some(fixed) = repaired(s) {
                *s = fixed;
            }
        }
        Value::Array(items) => items.iter_mut().for_each(repair),
        Value::Object(map) => map.values_mut().for_each(repair),
        _ => {}
    }
}

/// The text as it was written, when every accent in it is a misread one. One
/// that reads fine already leaves the whole text alone.
fn repaired(s: &str) -> Option<String> {
    if s.is_ascii() {
        return None;
    }
    let bytes = s.chars().map(windows_1252).collect::<Option<Vec<u8>>>()?;
    String::from_utf8(bytes).ok()
}

/// The byte a character was misread from.
fn windows_1252(c: char) -> Option<u8> {
    const HIGH: [char; 27] = [
        '€', '‚', 'ƒ', '„', '…', '†', '‡', 'ˆ', '‰', 'Š', '‹', 'Œ', 'Ž', '‘', '’', '“', '”', '•',
        '–', '—', '˜', '™', 'š', '›', 'œ', 'ž', 'Ÿ',
    ];
    const BYTES: [u8; 27] = [
        0x80, 0x82, 0x83, 0x84, 0x85, 0x86, 0x87, 0x88, 0x89, 0x8A, 0x8B, 0x8C, 0x8E, 0x91, 0x92,
        0x93, 0x94, 0x95, 0x96, 0x97, 0x98, 0x99, 0x9A, 0x9B, 0x9C, 0x9E, 0x9F,
    ];
    u8::try_from(u32::from(c))
        .ok()
        .or_else(|| HIGH.iter().position(|&h| h == c).map(|i| BYTES[i]))
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn puts_misread_accents_back() {
        let mut v = json!([{ "name": "Vaso NÂ° 7", "tags": ["decoraÃ§Ã£o", "itâ€™s"] }]);
        repair(&mut v);
        assert_eq!(
            v,
            json!([{ "name": "Vaso N° 7", "tags": ["decoração", "it’s"] }])
        );
    }

    #[test]
    fn leaves_good_text_and_addresses_alone() {
        let good = json!([
            "Vaso N° 7",
            "decoração",
            "«Café»",
            "花瓶",
            "plain",
            "https://x.test/NÂ°.stl"
        ]);
        let mut v = good.clone();
        repair(&mut v);
        assert_eq!(v, good);
    }
}
