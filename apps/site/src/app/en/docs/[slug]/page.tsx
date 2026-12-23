import { notFound } from "next/navigation";
import nav from "@/generated/nav.json";
import { pageMeta } from "@/lib/meta";
import { ROUTES } from "@/lib/site";
import { docBy, DocPage, docsOf } from "@/views/Docs";

type Props = { params: Promise<{ slug: string }> };
export const dynamicParams = false;
export const generateStaticParams = () => docsOf("en").map(({ slug }) => ({ slug }));

export async function generateMetadata({ params }: Props) {
  const doc = docBy("en", (await params).slug);
  if (!doc) return {};
  const pair = nav.docs.find((n) => n.en === doc.slug);
  const other = pair?.pt;
  return pageMeta("en", { en: `${ROUTES.docs.en}/${doc.slug}`, ...(other && { pt: `${ROUTES.docs.pt}/${other}` }) }, `${doc.title} · Brixell`, doc.description);
}

export default async function Page({ params }: Props) {
  const { slug } = await params;
  if (!docBy("en", slug)) notFound();
  return <DocPage lang="en" slug={slug} />;
}
