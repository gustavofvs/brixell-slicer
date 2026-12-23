import { pageMeta } from "@/lib/meta";
import { both } from "@/lib/site";
import { Releases } from "@/views/Releases";

export const metadata = pageMeta("pt", both("releases"), "Novidades do Brixell Slicer", "O que mudou em cada versão do Brixell Slicer.");

export default function Page() {
  return <Releases lang="pt" />;
}
