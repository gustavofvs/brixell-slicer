import { pageMeta } from "@/lib/meta";
import { both } from "@/lib/site";
import { CommunityPage } from "@/views/People";

export const metadata = pageMeta("en", both("community"), "Brixell Community: print settings that worked", "Slicer settings published by people who printed with them, ready to use with one click in Brixell Slicer.");

export default function Page() {
  return <CommunityPage lang="en" />;
}
