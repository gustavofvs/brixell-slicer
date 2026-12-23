import { articleMeta, ArticlePage, slugsOf } from "@/views/Articles";

type Props = { params: Promise<{ slug: string }> };
export const dynamicParams = false;
export const generateStaticParams = () => slugsOf("compare", "pt");
export const generateMetadata = async ({ params }: Props) => articleMeta("compare", "pt", (await params).slug);

export default async function Page({ params }: Props) {
  return <ArticlePage kind="compare" lang="pt" slug={(await params).slug} />;
}
