import { articleMeta, ArticlePage } from "@/views/Articles";

export const metadata = articleMeta("compare", "en", "index");

export default function Page() {
  return <ArticlePage kind="compare" lang="en" slug="index" />;
}
