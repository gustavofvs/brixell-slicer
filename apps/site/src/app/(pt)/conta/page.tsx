import { pageMeta } from "@/lib/meta";
import { both } from "@/lib/site";
import { AccountPage } from "@/views/People";

export const metadata = pageMeta("pt", both("account"), "Minha conta Brixell", "Crie sua conta Brixell grátis com o Google, escolha seu nome público e cuide do que você publicou.");

export default function Page() {
  return <AccountPage lang="pt" />;
}
