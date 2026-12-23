import { pageMeta } from "@/lib/meta";
import { both } from "@/lib/site";
import { CalculatorPage } from "@/views/Calculator";

export const metadata = pageMeta("en", both("calculator"), "3D print cost calculator: what to charge", "Work out what a 3D print costs and what to charge: filament, electricity, printer wear, failures, your time and shop commission. Free.");

export default function Page() {
  return <CalculatorPage lang="en" />;
}
