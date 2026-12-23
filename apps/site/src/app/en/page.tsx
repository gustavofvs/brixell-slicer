import { pageMeta } from "@/lib/meta";
import { both } from "@/lib/site";
import { Home } from "@/views/Home";

export const metadata = pageMeta("en", both("home"), "Brixell Slicer: a free 3D slicer for Bambu Lab and Anycubic", "Free, open source 3D slicer for Mac, Windows and Linux. Answer two questions and print. Try it with your own part, right in the browser.");

export default function Page() {
  return <Home lang="en" />;
}
