import { pageMeta } from "@/lib/meta";
import { both } from "@/lib/site";
import { Plans } from "@/views/Plans";

export const metadata = pageMeta("pt", both("plans"), "Planos do Brixell: o que vem na versão 0.5", "O que já existe no Brixell, o que a versão 0.5 vai trazer e como o desenvolvimento é feito, com o código aberto no GitHub.");

export default function Page() {
  return <Plans lang="pt" />;
}
