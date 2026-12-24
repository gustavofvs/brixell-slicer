import { pageMeta } from "@/lib/meta";
import { both } from "@/lib/site";
import { Erp } from "@/views/Erp";

export const metadata = pageMeta("en", both("erp"), "ERP for 3D printing: Brixell's idea", "The idea of the Brixell ERP for people who sell 3D printed parts: a sale comes in, the printer starts. It does not exist yet and comes after the slicer.");

export default function Page() {
  return <Erp lang="en" />;
}
