/**
 * The short part of a release's notes for the update prompt.
 * Full notes (docs/releases/v<version>.md) put a summary and highlights before a
 * `<!-- more -->` marker; the long sections after it stay on the GitHub release page.
 * Markdown marks are dropped because the prompt shows plain text.
 */
export function releaseSummary(body: string | undefined | null): string {
  if (!body) return "";
  const cut = body.indexOf("<!-- more -->");
  const head = cut >= 0 ? body.slice(0, cut) : body;
  return head
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
    .replace(/\*\*|__|`/g, "")
    .replace(/^#{1,6}\s+/gm, "")
    .replace(/^[ \t]*[-*][ \t]+/gm, "• ")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}
