import { pageMeta } from "@/lib/meta";
import { both } from "@/lib/site";
import { GuidesPage } from "@/views/Articles";

export const metadata = pageMeta("en", both("guides"), "3D printing guides: problems, settings and slicing", "Why prints come loose, string, warp or snap, and what to change in the slicer. Short guides with measured numbers.");

export default function Page() {
  return <GuidesPage lang="en" />;
}
