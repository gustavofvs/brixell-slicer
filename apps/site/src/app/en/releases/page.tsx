import { pageMeta } from "@/lib/meta";
import { both } from "@/lib/site";
import { Releases } from "@/views/Releases";

export const metadata = pageMeta("en", both("releases"), "Brixell Slicer releases", "What changed in every version of Brixell Slicer.");

export default function Page() {
  return <Releases lang="en" />;
}
