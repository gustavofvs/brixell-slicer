import { pageMeta } from "@/lib/meta";
import { both } from "@/lib/site";
import { Privacy } from "@/views/Privacy";

export const metadata = pageMeta("pt", both("privacy"), "Privacidade no Brixell Slicer", "O que fica no seu computador, o que a conta guarda e como apagar tudo.");

export default function Page() {
  return <Privacy lang="pt" />;
}
