import { pageMeta } from "@/lib/meta";
import { both } from "@/lib/site";
import { Download } from "@/views/Download";

export const metadata = pageMeta("en", both("download"), "Download Brixell Slicer for Mac, Windows and Linux", "Get the latest version of Brixell Slicer, free and with no account. Installers for Mac, Windows and Linux, and how to get past the first-time warning.");

export default function Page() {
  return <Download lang="en" />;
}
