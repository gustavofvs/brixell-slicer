import { pageMeta } from "@/lib/meta";
import { both } from "@/lib/site";
import { Videos } from "@/views/Videos";

export const metadata = pageMeta("pt", both("videos"), "Vídeos do Brixell Slicer", "Veja o Brixell fatiar, perguntar, pintar e usar plugins, gravado no próprio programa.");

export default function Page() {
  return <Videos lang="pt" />;
}
