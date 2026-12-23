import { pageMeta } from "@/lib/meta";
import { both } from "@/lib/site";
import { DocsHome } from "@/views/Docs";

export const metadata = pageMeta("en", both("docs"), "Brixell Slicer documentation", "How to install, slice, print, paint, calibrate and fix problems in Brixell, written for beginners.");

export default function Page() {
  return <DocsHome lang="en" />;
}
