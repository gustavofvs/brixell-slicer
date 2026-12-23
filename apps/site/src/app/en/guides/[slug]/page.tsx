import { articleMeta, ArticlePage, slugsOf } from "@/views/Articles";

type Props = { params: Promise<{ slug: string }> };
export const dynamicParams = false;
export const generateStaticParams = () => slugsOf("guides", "en");
export const generateMetadata = async ({ params }: Props) => articleMeta("guides", "en", (await params).slug);

export default async function Page({ params }: Props) {
  return <ArticlePage kind="guides" lang="en" slug={(await params).slug} />;
}
