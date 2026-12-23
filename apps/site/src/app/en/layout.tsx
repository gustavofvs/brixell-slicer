import type { ReactNode } from "react";
import { Shell } from "@/components/Shell";

export { viewport } from "@/lib/meta";

export default function Layout({ children }: { children: ReactNode }) {
  return <Shell lang="en">{children}</Shell>;
}
