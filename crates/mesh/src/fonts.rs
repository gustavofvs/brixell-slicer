//! Fonts that come with the app (see `resources/fonts`), so a personalized
//! piece looks the same on every computer. Each was picked for strokes thick
//! enough to print and for having the accents of the app's languages.

macro_rules! font {
    ($file:literal) => {
        include_bytes!(concat!("../../../resources/fonts/", $file)).as_slice()
    };
}

/// Family names, in the order they are offered.
pub const FAMILIES: [&str; 8] = [
    "Fredoka",
    "Lilita One",
    "Titan One",
    "Baloo 2",
    "Archivo Black",
    "Anton",
    "Bungee",
    "Pacifico",
];

pub(crate) const DATA: [&[u8]; 8] = [
    font!("fredoka.ttf"),
    font!("lilita-one.ttf"),
    font!("titan-one.ttf"),
    font!("baloo2.ttf"),
    font!("archivo-black.ttf"),
    font!("anton.ttf"),
    font!("bungee.ttf"),
    font!("pacifico.ttf"),
];
