import { pageMeta } from "@/lib/meta";
import { both } from "@/lib/site";
import { CalculatorPage } from "@/views/Calculator";

export const metadata = pageMeta("pt", both("calculator"), "Calculadora de preço de impressão 3D grátis", "Calcule quanto custa e quanto cobrar por uma peça impressa em 3D: filamento, energia, desgaste, falhas, trabalho e comissão da loja.");

export default function Page() {
  return <CalculatorPage lang="pt" />;
}
