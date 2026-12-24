/** "Câmera" → "camera", so a search finds a word with or without its accents. */
export function foldText(text: string): string {
  return text
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .toLowerCase();
}

/**
 * Whether a question touches a topic. Each entry is a piece of a word, already without accents;
 * "turn off nozzle" needs all of its pieces somewhere in the question.
 */
export function mentions(question: string, topic: readonly string[]): boolean {
  return topic.some((entry) => entry.split(" ").every((piece) => question.includes(piece)));
}
