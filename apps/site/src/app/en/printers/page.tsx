import { pageMeta } from "@/lib/meta";
import { both } from "@/lib/site";
import { PrintersPage } from "@/views/Printers";

export const metadata = pageMeta("en", both("printers"), "Printers in Brixell Slicer: Bambu Lab and Anycubic", "A slicer for every Bambu Lab and Anycubic filament printer, with the makers’ settings. See the plate, nozzles and how to send to yours.");

export default function Page() {
  return <PrintersPage lang="en" />;
}
