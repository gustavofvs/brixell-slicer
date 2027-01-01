# Fonts for "Make it now"

Eight fonts that come with the app, so a name looks the same on every computer. They are built into the program (`crates/mesh/src/fonts.rs`) and used by the screen too.

They come from [Google Fonts](https://github.com/google/fonts) and are under the SIL Open Font License 1.1, not the license of this repository. Each `*.OFL.txt` is the license of the font with the same name.

| File | Font | Changed from the original |
|---|---|---|
| `fredoka.ttf` | Fredoka | One weight, Latin characters only |
| `baloo2.ttf` | Baloo 2 | One weight, Latin characters only |
| `archivo-black.ttf` | Archivo Black | Latin characters only |
| `anton.ttf` | Anton | Latin characters only |
| `bungee.ttf` | Bungee | Latin characters only |
| `pacifico.ttf` | Pacifico | Latin characters only |
| `lilita-one.ttf` | Lilita One | No: "Lilita" is a reserved name |
| `titan-one.ttf` | Titan One | No: "Titan" is a reserved name |

To add one: no stroke may be too thin to print, its license must allow bundling, and a font with a reserved name has to stay unmodified. Then list it in `fonts.rs`, `maker.ts` and `fonts.css`.
