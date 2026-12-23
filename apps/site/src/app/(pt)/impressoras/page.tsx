import { pageMeta } from "@/lib/meta";
import { both } from "@/lib/site";
import { PrintersPage } from "@/views/Printers";

export const metadata = pageMeta("pt", both("printers"), "Impressoras do Brixell Slicer: Bambu Lab e Anycubic", "Fatiador para todas as impressoras de filamento Bambu Lab e Anycubic, com os ajustes do fabricante. Veja mesa, bicos e como enviar para a sua.");

export default function Page() {
  return <PrintersPage lang="pt" />;
}
