import { useTheme } from "@/lib/theme";

/** Rendered art that exists once per theme. Decorative: the words beside it carry the meaning. */
export function ThemedArt({ light, dark, className }: { light: string; dark: string; className?: string }) {
  const { resolved } = useTheme();
  return <img src={resolved === "dark" ? dark : light} alt="" draggable={false} className={className} />;
}
