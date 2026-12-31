import { describe, expect, it } from "vitest";
import { releaseHighlights, releaseKind } from "./releaseNotes";

const NOTES = `This version lets Brix decide.

- **No questions.** With **Decide from the part alone**, Brix [reads](https://x.y) the shape.
- **Bambu Lab on your network**: live panel and camera
- More than 40 fixes
- **Fourth.** Left for the site.

**Printer support:** Bambu Lab.

<!-- more -->

## New

- Long text.

## Fixes

<!-- app:pt-BR
Esta versão deixa o Brix decidir.

- **Sem perguntas.** O Brix olha o formato.
-->`;

describe("releaseKind", () => {
  it("tells a new generation, new features and corrections apart", () => {
    expect(releaseKind("0.6.0", "0.5.4", "## Fixes")).toBe("version");
    expect(releaseKind("0.5.5", "0.5.4", "## New\n\n## Fixes")).toBe("features");
    expect(releaseKind("0.5.5", "0.5.4", "## What's new\r\n\r\n## Fixes\r\n")).toBe("features");
    expect(releaseKind("0.3.3", "0.3.2", "## Fixes\r\n\r\n## Known issues")).toBe("fixes");
    expect(releaseKind("0.5.5", "0.5.4", undefined)).toBe("features");
  });
});

describe("releaseHighlights", () => {
  it("keeps the first three, without Markdown", () => {
    expect(releaseHighlights(NOTES, "de")).toEqual([
      { title: "No questions", text: "With Decide from the part alone, Brix reads the shape." },
      { title: "Bambu Lab on your network", text: "live panel and camera" },
      { title: "More than 40 fixes", text: "" },
    ]);
  });

  it("uses the language of the app when the release has it", () => {
    const pt = [{ title: "Sem perguntas", text: "O Brix olha o formato." }];
    expect(releaseHighlights(NOTES, "pt-BR")).toEqual(pt);
    expect(releaseHighlights(NOTES.replace(/\n/g, "\r\n"), "pt-BR")).toEqual(pt);
  });

  it("falls back to the first paragraph, and to nothing", () => {
    expect(releaseHighlights("Just a small fix.\n\nMore.", "en-US")).toEqual([{ title: "", text: "Just a small fix." }]);
    expect(releaseHighlights(null, "en-US")).toEqual([]);
  });
});
