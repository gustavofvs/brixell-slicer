import { pageMeta } from "@/lib/meta";
import { both } from "@/lib/site";
import { Plans } from "@/views/Plans";

export const metadata = pageMeta("en", both("plans"), "Brixell roadmap: what version 0.5 brings", "What Brixell already does, what version 0.5 will bring and how it is made, with its code open on GitHub.");

export default function Page() {
  return <Plans lang="en" />;
}
