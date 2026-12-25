import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import ts from "typescript";
import { expect, it } from "vitest";

const SRC = join(__dirname, "..");
const LIVE = new Set(["t", "settingTexts", "settingPageLabels", "settingPageShort", "settingGroupLabels", "settingShort", "strengthLabels", "because", "guideLabels", "guideUnits"]);

/** Where a file reads a text once, while it loads: that text would stay in the first language forever. */
function frozenTexts(path: string): string[] {
  const source = readFileSync(path, "utf8");
  if (!source.includes('i18n"')) return [];
  const file = ts.createSourceFile(path, source, ts.ScriptTarget.Latest, true);
  const found: string[] = [];
  const visit = (node: ts.Node) => {
    // Functions run later, and types are gone by then.
    if (ts.isFunctionLike(node) || ts.isTypeNode(node) || ts.isImportDeclaration(node)) return;
    if (ts.isIdentifier(node) && LIVE.has(node.text) && !(ts.isPropertyAccessExpression(node.parent) && node.parent.name === node)) {
      found.push(`${path.slice(SRC.length + 1)}:${file.getLineAndCharacterOfPosition(node.getStart()).line + 1}`);
    }
    ts.forEachChild(node, visit);
  };
  visit(file);
  return found;
}

it("reads every text while drawing, so a new language reaches it", () => {
  const files = readdirSync(SRC, { recursive: true, encoding: "utf8" }).filter((f) => /\.tsx?$/.test(f) && !/\.test\.tsx?$/.test(f) && !f.startsWith("i18n"));
  expect(files.length).toBeGreaterThan(100);
  expect(files.flatMap((f) => frozenTexts(join(SRC, f)))).toEqual([]);
});
