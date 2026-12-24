import { pageMeta } from "@/lib/meta";
import { both } from "@/lib/site";
import { Erp } from "@/views/Erp";

export const metadata = pageMeta("pt", both("erp"), "ERP para impressão 3D: a ideia do Brixell", "A ideia do ERP do Brixell para quem vende peças impressas em 3D: a venda entra, a impressora começa. Ainda não existe e vem depois do fatiador.");

export default function Page() {
  return <Erp lang="pt" />;
}
