import { pageMeta } from "@/lib/meta";
import { both } from "@/lib/site";
import { Videos } from "@/views/Videos";

export const metadata = pageMeta("en", both("videos"), "Brixell Slicer videos", "Watch Brixell slice, ask questions, paint and use plugins, recorded in the app itself.");

export default function Page() {
  return <Videos lang="en" />;
}
