import { pageMeta } from "@/lib/meta";
import { both } from "@/lib/site";
import { Home } from "@/views/Home";

export const metadata = pageMeta("pt", both("home"), "Brixell Slicer: fatiador 3D grátis em português", "Fatiador 3D grátis para Mac, Windows e Linux. Responda duas perguntas e imprima na sua Bambu Lab ou Anycubic. Teste com a sua peça sem instalar nada.");

export default function Page() {
  return <Home lang="pt" />;
}
