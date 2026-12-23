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
  return pageMeta("pt", both("printers", `/${p.slug}`), `Fatiador para ${p.vendor} ${p.model}`, `Fatie e imprima na ${p.vendor} ${p.model} com o Brixell, grátis e em português: mesa de ${p.bed.join(" × ")} mm, bicos ${p.nozzles.join(", ")} mm e como enviar o arquivo.`);
}

export default async function Page({ params }: Props) {
  const printer = printerBy((await params).slug);
  if (!printer) notFound();
  return <PrinterPage lang="pt" printer={printer} />;
}
