import { articleMeta, ArticlePage } from "@/views/Articles";

export const metadata = articleMeta("compare", "pt", "index");

export default function Page() {
  return <ArticlePage kind="compare" lang="pt" slug="index" />;
}
