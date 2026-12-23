import { notFound } from "next/navigation";
import printers from "@/generated/printers.json";
import { pageMeta } from "@/lib/meta";
import { both } from "@/lib/site";
import { printerBy, PrinterPage } from "@/views/Printers";

type Props = { params: Promise<{ slug: string }> };
export const dynamicParams = false;
export const generateStaticParams = () => printers.map(({ slug }) => ({ slug }));

export async function generateMetadata({ params }: Props) {
  const p = printerBy((await params).slug);
  if (!p) return {};
  return pageMeta("en", both("printers", `/${p.slug}`), `Slicer for the ${p.vendor} ${p.model}`, `Slice and print on the ${p.vendor} ${p.model} with Brixell, free: ${p.bed.join(" × ")} mm plate, ${p.nozzles.join(", ")} mm nozzles and how to send the file.`);
}

export default async function Page({ params }: Props) {
  const printer = printerBy((await params).slug);
  if (!printer) notFound();
  return <PrinterPage lang="en" printer={printer} />;
}
