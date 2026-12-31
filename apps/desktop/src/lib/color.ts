/** WCAG relative luminance of a hex color, 0 black to 1 white; null when it is not one. */
export function luminance(hex: string): number | null {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
  if (!m) return null;
  const n = parseInt(m[1]!, 16);
  const ch = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((v) => {
    const c = v / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * ch[0]! + 0.7152 * ch[1]! + 0.0722 * ch[2]!;
}

/** Black or white, whichever reads better on the given hex background. */
export function readableOn(hex: string): "#000000" | "#ffffff" {
  const lum = luminance(hex);
  if (lum === null) return "#000000";
  // Contrast with black is (L + 0.05) / 0.05; with white 1.05 / (L + 0.05).
  return (lum + 0.05) / 0.05 >= 1.05 / (lum + 0.05) ? "#000000" : "#ffffff";
}
