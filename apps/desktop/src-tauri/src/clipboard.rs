//! Puts a picture or a text where the next paste finds it. The webview's own
//! clipboard refuses pictures on some systems, so this goes to the system.

use crate::workspace::AppError;
use arboard::{Clipboard, ImageData};
use std::sync::Mutex;
use tauri::ipc::{InvokeBody, Request};

/// On Linux what was copied lives only as long as this does.
static CLIPBOARD: Mutex<Option<Clipboard>> = Mutex::new(None);

/// Four bytes a pixel, far over any picture the app makes.
const MAX_SIDE: usize = 8192;

fn with_clipboard(
    copy: impl FnOnce(&mut Clipboard) -> Result<(), arboard::Error>,
) -> Result<(), AppError> {
    let failed = |e: arboard::Error| AppError::new("copyFailed", e);
    let mut held = CLIPBOARD
        .lock()
        .unwrap_or_else(std::sync::PoisonError::into_inner);
    let clipboard = match &mut *held {
        Some(c) => c,
        empty => empty.insert(Clipboard::new().map_err(failed)?),
    };
    copy(clipboard).map_err(failed)
}

/// The size a picture says it has, when its bytes agree.
fn checked_size(width: Option<&str>, bytes: usize) -> Option<(usize, usize)> {
    let width: usize = width?.parse().ok()?;
    if width == 0 || width > MAX_SIDE || !bytes.is_multiple_of(width * 4) {
        return None;
    }
    let height = bytes / (width * 4);
    (1..=MAX_SIDE).contains(&height).then_some((width, height))
}

/// Takes the pixels as the canvas has them: RGBA, row by row, `x-width` wide.
#[tauri::command(async)]
pub fn copy_picture(request: Request<'_>) -> Result<(), AppError> {
    let InvokeBody::Raw(pixels) = request.body() else {
        return Err(AppError::new("copyFailed", "expected bytes"));
    };
    let width = request
        .headers()
        .get("x-width")
        .and_then(|w| w.to_str().ok());
    let (width, height) = checked_size(width, pixels.len())
        .ok_or_else(|| AppError::new("copyFailed", "not a picture"))?;
    with_clipboard(|c| {
        c.set_image(ImageData {
            width,
            height,
            bytes: pixels.into(),
        })
    })
}

#[tauri::command(async)]
pub fn copy_text(text: String) -> Result<(), AppError> {
    with_clipboard(|c| c.set_text(text))
}

#[cfg(test)]
mod tests {
    use super::checked_size;

    #[test]
    fn a_picture_needs_all_its_pixels() {
        assert_eq!(checked_size(Some("2"), 24), Some((2, 3)));
        assert_eq!(checked_size(Some("2"), 25), None);
        assert_eq!(checked_size(Some("2"), 0), None);
        assert_eq!(checked_size(Some("0"), 0), None);
        assert_eq!(checked_size(Some("-1"), 4), None);
        assert_eq!(checked_size(None, 24), None);
        assert_eq!(checked_size(Some("99999999"), 0), None);
    }
}
