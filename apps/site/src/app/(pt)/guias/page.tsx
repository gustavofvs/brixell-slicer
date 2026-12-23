import { pageMeta } from "@/lib/meta";
import { both } from "@/lib/site";
import { GuidesPage } from "@/views/Articles";

export const metadata = pageMeta("pt", both("guides"), "Guias de impressão 3D: problemas, ajustes e fatiador", "Por que a peça solta, faz fios, empena ou quebra, o que muda no fatiador e quanto cobrar. Guias curtos, com números medidos.");

export default function Page() {
  return <GuidesPage lang="pt" />;
}
