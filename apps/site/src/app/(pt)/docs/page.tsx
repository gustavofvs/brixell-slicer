import { pageMeta } from "@/lib/meta";
import { both } from "@/lib/site";
import { DocsHome } from "@/views/Docs";

export const metadata = pageMeta("pt", both("docs"), "Documentação do Brixell Slicer", "Como instalar, fatiar, imprimir, pintar, calibrar e resolver problemas no Brixell, explicado para quem está começando.");

export default function Page() {
  return <DocsHome lang="pt" />;
}
