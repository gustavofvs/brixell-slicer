import { notFound } from "next/navigation";
import nav from "@/generated/nav.json";
import { pageMeta } from "@/lib/meta";
import { ROUTES } from "@/lib/site";
import { docBy, DocPage, docsOf } from "@/views/Docs";

type Props = { params: Promise<{ slug: string }> };
export const dynamicParams = false;
export const generateStaticParams = () => docsOf("pt").map(({ slug }) => ({ slug }));

export async function generateMetadata({ params }: Props) {
  const doc = docBy("pt", (await params).slug);
  if (!doc) return {};
  const pair = nav.docs.find((n) => n.pt === doc.slug);
  const other = pair?.en;
  return pageMeta("pt", { pt: `${ROUTES.docs.pt}/${doc.slug}`, ...(other && { en: `${ROUTES.docs.en}/${other}` }) }, `${doc.title} · Brixell`, doc.description);
}

export default async function Page({ params }: Props) {
  const { slug } = await params;
  if (!docBy("pt", slug)) notFound();
  return <DocPage lang="pt" slug={slug} />;
}
