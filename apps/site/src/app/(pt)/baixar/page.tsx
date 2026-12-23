import { pageMeta } from "@/lib/meta";
import { both } from "@/lib/site";
import { Download } from "@/views/Download";

export const metadata = pageMeta("pt", both("download"), "Baixar o Brixell Slicer para Mac, Windows e Linux", "Baixe a versão mais nova do Brixell Slicer, grátis e sem conta. Instaladores para Mac, Windows e Linux e como passar pelo aviso da primeira vez.");

export default function Page() {
  return <Download lang="pt" />;
}
