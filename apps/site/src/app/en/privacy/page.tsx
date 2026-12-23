import { pageMeta } from "@/lib/meta";
import { both } from "@/lib/site";
import { Privacy } from "@/views/Privacy";

export const metadata = pageMeta("en", both("privacy"), "Privacy in Brixell Slicer", "What stays on your computer, what an account stores and how to delete it all.");

export default function Page() {
  return <Privacy lang="en" />;
}
