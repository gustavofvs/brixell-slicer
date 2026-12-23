import { pageMeta } from "@/lib/meta";
import { both } from "@/lib/site";
import { CommunityPage } from "@/views/People";

export const metadata = pageMeta("pt", both("community"), "Comunidade Brixell: ajustes de impressão que deram certo", "Ajustes de fatiador publicados por quem já imprimiu com eles, para usar com um clique no Brixell Slicer.");

export default function Page() {
  return <CommunityPage lang="pt" />;
}
