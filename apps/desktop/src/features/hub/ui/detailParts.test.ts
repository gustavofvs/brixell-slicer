import { describe, expect, it } from "vitest";
import { parseDetailContent, tryParseLooseJson } from "./detailParts";

describe("tryParseLooseJson", () => {
  it("parses Thingiverse JSON arrays containing unescaped newlines", () => {
    const broken =
      '[{"infill":"100% in model but any is fine.\n","notes":"Print flat side down.\nThank you!","printer":"MakerBot Replicator 2\n","printer brand":"MakerBot\n","rafts":"No","resolution":".2mm layer height\n","supports":"No"}]';

    const parsed = tryParseLooseJson(broken) as Record<string, string>[];
    expect(Array.isArray(parsed)).toBe(true);
    expect(parsed[0]?.printer).toBe("MakerBot Replicator 2\n");
    expect(parsed[0]?.supports).toBe("No");
  });
});

describe("parseDetailContent", () => {
  it("parses V29-style Thingiverse payloads without raw JSON or null sections", () => {
    const result = parseDetailContent({
      description: '[{"content":"Great whistle!\nEnjoy!\n"}]',
      instructions: "null",
      detailsParts: [
        {
          kind: "settings",
          name: "Print Settings",
          data: '[{"infill":"100% in model but any is fine.\n","notes":"To print with no supports print with flat top side down.\nThank you James!\n","printer":"MakerBot Replicator 2\n","printer brand":"MakerBot\n","rafts":"No","resolution":".2mm layer height in model but any is fine.\n","supports":"No"}]',
        },
        { kind: "section", name: "Post-Printing", data: "null" },
        { kind: "section", name: "How I Designed This", data: "null" },
        { kind: "section", name: "Custom Section", data: "null" },
        {
          kind: "section",
          name: "Custom Section",
          data: '[{"content":"As a teenager I worked as a lifeguard.\n","title":"Why I Designed This Whistle"},{"video":""},{"video":""}]',
        },
      ],
    });

    expect(result.description).toBe("Great whistle!\nEnjoy!");
    expect(result.instructions).toBeNull();
    expect(result.printSettings).not.toBeNull();
    expect(result.printSettings?.specs).toEqual([
      { key: "printer", label: "Impressora", value: "MakerBot Replicator 2", tone: "neutral" },
      { key: "printer_brand", label: "Marca", value: "MakerBot", tone: "neutral" },
      { key: "resolution", label: "Resolução", value: ".2mm layer height in model but any is fine.", tone: "neutral" },
      { key: "infill", label: "Preenchimento", value: "100% in model but any is fine.", tone: "neutral" },
      { key: "supports", label: "Suportes", value: "Não", tone: "good" },
      { key: "rafts", label: "Raft", value: "Não", tone: "neutral" },
    ]);
    expect(result.printSettings?.notes).toBe("To print with no supports print with flat top side down.\nThank you James!");
    expect(result.sections).toEqual([
      {
        title: "Why I Designed This Whistle",
        body: "As a teenager I worked as a lifeguard.",
        videos: [],
      },
    ]);
  });

  it("extracts non-empty video URLs from custom sections and ignores empty video entries", () => {
    const result = parseDetailContent({
      description: "Demo",
      instructions: "",
      detailsParts: [
        {
          kind: "section",
          name: "Custom Section",
          data: JSON.stringify([
            { title: "Build Log", content: "Assembly guide below." },
            { video: "" },
            { video: "https://youtu.be/dQw4w9WgXcQ" },
          ]),
        },
      ],
    });

    expect(result.sections).toEqual([
      {
        title: "Build Log",
        body: "Assembly guide below.",
        videos: ["https://youtu.be/dQw4w9WgXcQ"],
      },
    ]);
  });

  it("keeps plain markdown detail parts and deduplicates Summary", () => {
    const result = parseDetailContent({
      description: "Same text",
      instructions: "Use brim for tall parts.",
      detailsParts: [
        { kind: "summary", name: "Summary", data: "Same text" },
        { kind: "section", name: "Post-Printing", data: "Sand edges lightly." },
      ],
    });

    expect(result.description).toBe("Same text");
    expect(result.instructions).toBe("Use brim for tall parts.");
    expect(result.printSettings).toBeNull();
    expect(result.sections).toEqual([
      {
        title: "Pós-processamento",
        body: "Sand edges lightly.",
        videos: [],
      },
    ]);
  });

  it("strips HTML wrapper tags and decodes entities in Thingiverse author print settings", () => {
    const result = parseDetailContent({
      description: "<p>Cute Mini Octopus</p>",
      instructions: "",
      detailsParts: [
        {
          kind: "settings",
          name: "Print Settings",
          data: JSON.stringify([
            {
              printer: "<div><p>Hephestos 2</p></div>",
              resolution: "<div><p>200 &micro;m</p></div>",
              infill: "<div><p>Tentacles 0%; Head 15%</p></div>",
              supports: "No",
              rafts: "No",
              filament_material: "<div><p>PLA</p></div>",
              filament_brand: "<div><p>BQ</p></div>",
              filament_color: "<div><p>Printed in many colors</p></div>",
            },
          ]),
        },
      ],
    });

    expect(result.description).toBe("Cute Mini Octopus");
    expect(result.printSettings?.specs).toEqual([
      { key: "printer", label: "Impressora", value: "Hephestos 2", tone: "neutral" },
      { key: "resolution", label: "Resolução", value: "200 µm", tone: "neutral" },
      { key: "infill", label: "Preenchimento", value: "Tentacles 0%; Head 15%", tone: "neutral" },
      { key: "supports", label: "Suportes", value: "Não", tone: "good" },
      { key: "rafts", label: "Raft", value: "Não", tone: "neutral" },
      { key: "filament_material", label: "Material", value: "PLA", tone: "neutral" },
      { key: "filament_brand", label: "Marca do filamento", value: "BQ", tone: "neutral" },
      { key: "filament_color", label: "Cor", value: "Printed in many colors", tone: "neutral" },
    ]);
  });
});
